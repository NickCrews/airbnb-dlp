/**
 * Shared parts of the rate-limit tools: listing ids without a network, the
 * send log every experiment writes, and the window counts that turn a log
 * into evidence for or against a limit.
 *
 * A limit "C requests in any T seconds" is consistent with the observations
 * when no log ever had more than C requests in a T-second window without a
 * refusal (`maxAccepted[T] <= C`), and every refusal it is meant to explain
 * came with more than C in the T seconds up to it (`atRefusal[T] > C`).
 *
 * Requests are counted per operation: alternating listing and calendar
 * requests at 20 a second ran 395 of each before a refusal, where listing
 * requests alone at 10 a second are refused after about 220.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { makeCreateClient } from '../../../src/client.ts';
import { replayTransport, type Recording } from '../../../src/testing/index.ts';
import type { Clock, SearchQuery } from '../../../src/types.ts';

const root = new URL('../../../', import.meta.url);

/** Window lengths, in seconds, that logs are summarised over. */
export const WINDOWS_S = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 22, 25, 30, 40, 50, 60, 90, 120, 180, 240, 280, 300, 320, 360, 420, 480, 600];

/** One request an experiment sent: ms since its first request, the status (0: no response), and what it asked for. */
export interface Send {
  at: number;
  status: number;
  operation?: string;
}

/** Listing ids from the recorded search fixtures, without sending anything. */
export async function fixtureIds(): Promise<string[]> {
  const ids = new Set<string>();
  // Replayed, so the client's pace only needs time to pass, not to wait.
  let now = 0;
  const clock: Clock = { now: () => now, sleep: async (ms) => void (now += ms) };
  for (const file of readdirSync(new URL('fixtures/search/', root))) {
    const fixture = JSON.parse(gunzipSync(readFileSync(new URL(`fixtures/search/${file}`, root))).toString()) as { inputs: SearchQuery[]; recordings: Recording[] };
    const client = makeCreateClient(null)({ transport: replayTransport(fixture.recordings), clock });
    for (const hit of (await client.search(fixture.inputs).all()).items) ids.add(hit.listing.id);
  }
  return [...ids];
}

export interface WindowCounts {
  /** Most requests in any T-second window ending at a request that was answered normally. */
  maxAccepted: Record<string, number>;
  /** Requests in the T seconds up to and including the first refusal; absent without one. */
  atRefusal: Record<string, number> | null;
}

/** A refusal: any status other than 200, or no response. */
export const refused = (s: Send) => s.status !== 200;

const operationOf = (s: Send) => s.operation ?? 'listing';

/** Counts per operation: the most of one operation in a window, and the refused operation's count up to the refusal. */
export function windowCounts(sends: Send[], windowsS: number[] = WINDOWS_S): WindowCounts {
  const sorted = [...sends].sort((a, b) => a.at - b.at);
  const first = sorted.findIndex(refused);
  const accepted = first < 0 ? sorted : sorted.slice(0, first);
  const byOperation = new Map<string, Send[]>();
  for (const s of accepted) byOperation.set(operationOf(s), [...(byOperation.get(operationOf(s)) ?? []), s]);
  const maxAccepted: Record<string, number> = {};
  const atRefusal: Record<string, number> | null = first < 0 ? null : {};
  for (const t of windowsS) {
    const ms = t * 1000;
    let most = 0;
    for (const list of byOperation.values()) {
      for (let i = 0, j = 0; i < list.length; i++) {
        while (list[i]!.at - list[j]!.at >= ms) j++;
        most = Math.max(most, i - j + 1);
      }
    }
    maxAccepted[t] = most;
    if (atRefusal) {
      const last = sorted[first]!;
      atRefusal[t] = sorted.slice(0, first + 1).filter((s) => s.at > last.at - ms && operationOf(s) === operationOf(last)).length;
    }
  }
  return { maxAccepted, atRefusal };
}

/** Evenly spaced sends at a fixed pace, for observations recorded before experiments kept send logs. */
export function fixedPaceSends(rps: number, requests: number, refusedAt: number | null): Send[] {
  return Array.from({ length: requests }, (_, i) => ({ at: Math.round((i * 1000) / rps), status: refusedAt !== null && i + 1 >= refusedAt ? 401 : 200 }));
}
