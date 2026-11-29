/**
 * Tells a refusal of the client from a rejection of one request, for
 * responses classified RequestRejected (a 4xx other than 403, 428 or 429).
 *
 * Airbnb refuses an IP address that sends too much with statuses other than
 * 429: a run of 401s on every GraphQL operation, after earlier requests
 * succeeded. Failing each item with RequestRejected would burn through the
 * batch at full pace. A rejection is a suspected refusal when its status is
 * 401, or when the same operation has succeeded before on this client: a
 * rotated persisted-query hash fails from the first request and stays a
 * RequestRejected.
 *
 * A suspected refusal pauses the whole client, for longer at each step, and
 * the scheduler lets one request at a time through until one succeeds. When
 * the last pause has not helped, the call ends as Blocked. The guard belongs to
 * the client, so a later call on a client whose refusal ended a call is
 * refused at its first matching response instead of starting over.
 */

/** Pauses at each step of a refusal; after the last, the call ends as Blocked. */
export const REFUSAL_PAUSES_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 240_000];

/** A request URL's operation: the GraphQL operation name, or the page's first path segment. */
export function operationOf(url: string): string {
  const { pathname } = new URL(url);
  const api = /^\/api\/v3\/([^/]+)/.exec(pathname);
  if (api) return api[1]!;
  return `/${pathname.split('/')[1] ?? ''}`;
}

export type RefusalDecision =
  /** Not a refusal of the client: the request itself is rejected. */
  | { kind: 'rejected' }
  /** Send the request again. `pauseMs` is set when this response starts a new step. */
  | { kind: 'retry'; pauseMs: number | null; first: boolean }
  /** The client is refused: end the call. */
  | { kind: 'blocked'; pausedMs: number };

interface Episode {
  step: number;
  /** When the current step's pause began. */
  pausedAt: number;
  pausedMs: number;
  operations: Set<string>;
}

export class RefusalGuard {
  private readonly successes = new Map<string, number>();
  private episode: Episode | null = null;
  /** The status of a refusal that ended a call, until an operation succeeds again. */
  private refusedStatus: number | null = null;

  /** Successful responses so far for one operation. */
  served(operation: string): number {
    return this.successes.get(operation) ?? 0;
  }

  succeeded(operation: string): void {
    this.successes.set(operation, this.served(operation) + 1);
    if (this.episode?.operations.has(operation)) this.episode = null;
    this.refusedStatus = null;
  }

  /**
   * Decides what a rejected response means. `sentAt` is when its request was
   * sent; `servedBefore` is served(operation) when this request was first
   * refused, or null if it has not been.
   */
  rejected(operation: string, status: number, sentAt: number, now: number, servedBefore: number | null): RefusalDecision {
    const suspect = status === 401 || this.served(operation) > 0 || this.episode !== null || this.refusedStatus === status;
    if (!suspect) return { kind: 'rejected' };
    // The same operation succeeded for other requests since this one was first refused.
    if (servedBefore !== null && this.served(operation) > servedBefore) return { kind: 'rejected' };
    if (this.refusedStatus === status && this.episode === null) return { kind: 'blocked', pausedMs: 0 };
    const episode = this.episode;
    // Sent before the current pause began: wait it out with the others.
    if (episode && sentAt < episode.pausedAt) {
      episode.operations.add(operation);
      return { kind: 'retry', pauseMs: null, first: false };
    }
    const step = episode ? episode.step + 1 : 0;
    if (step >= REFUSAL_PAUSES_MS.length) {
      this.episode = null;
      this.refusedStatus = status;
      return { kind: 'blocked', pausedMs: episode?.pausedMs ?? 0 };
    }
    const pauseMs = REFUSAL_PAUSES_MS[step]!;
    const operations = episode?.operations ?? new Set<string>();
    operations.add(operation);
    this.episode = { step, pausedAt: now, pausedMs: (episode?.pausedMs ?? 0) + pauseMs, operations };
    return { kind: 'retry', pauseMs, first: step === 0 };
  }
}
