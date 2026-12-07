import type { Clock } from '../types.ts';

interface Waiter {
  resolve(release: () => void): void;
  reject(reason: unknown): void;
}

/**
 * A default client's pace, set from measurements of Airbnb's limits
 * (research/rate-limit/README.md). Airbnb refuses an IP address that sends
 * about 1,265 requests of one operation in 5 minutes, or about 125 in 12
 * seconds, and the refusal lasts longer than a call could wait. It gives no
 * warning first, so the pace is fixed below those limits rather than found by
 * speeding up until refused: a bucket of DEFAULT_BUCKET_CAPACITY starts, refilled
 * at DEFAULT_BUCKET_REFILL_PER_SECOND, with at most DEFAULT_CONCURRENCY in
 * flight: at most about 80 starts in any 12 seconds and 1,030 in any 5 minutes
 * (src/implementation/test/pace.test.ts). Callers can only lower them.
 */
export const DEFAULT_BUCKET_CAPACITY = 40;
export const DEFAULT_BUCKET_REFILL_PER_SECOND = 3.3;
export const DEFAULT_CONCURRENCY = 8;

export interface SchedulerOptions {
  /** The most request starts the bucket holds: how many can go at once. */
  capacity: number;
  /** Starts the bucket regains each second: the pace after the first `capacity`. */
  refillPerSecond: number;
  /** The most requests in flight. */
  concurrency: number;
  /** Receives each pause, with the refill rate. */
  onPause?: (refillPerSecond: number, pauseMs: number) => void;
}

/**
 * One request budget for a client: a token bucket on request starts, and a cap
 * on requests in flight. Each start takes a token; the bucket holds at most
 * `capacity` and gains `refillPerSecond` a second. Slots go round-robin across
 * the calls that are waiting, so a long call cannot starve another. A rate
 * limit with a Retry-After pauses every request for that long.
 */
export class Scheduler {
  private readonly onPause: SchedulerOptions['onPause'];
  private readonly concurrency: number;
  private readonly queues = new Map<number, Waiter[]>();
  private ring: number[] = [];
  private turn = 0;
  private active = 0;
  private pausedUntil = -Infinity;
  private pumping = false;
  private readonly clock: Clock;
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private tokens: number;
  private filledAt: number;

  constructor(clock: Clock, options: SchedulerOptions) {
    this.clock = clock;
    this.capacity = options.capacity;
    this.refillPerSecond = options.refillPerSecond;
    this.concurrency = options.concurrency;
    this.onPause = options.onPause;
    this.tokens = options.capacity;
    this.filledAt = clock.now();
  }

  /** Holds every request back for `pauseMs`, as a rate limit's Retry-After asks. */
  pause(pauseMs: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.clock.now() + pauseMs);
    this.onPause?.(this.refillPerSecond, pauseMs);
  }

  /** Tokens in the bucket now. */
  private refill(): number {
    const now = this.clock.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.filledAt) / 1000) * this.refillPerSecond);
    this.filledAt = now;
    return this.tokens;
  }

  /** How long until the bucket holds a token for another start. */
  private bucketWait(): number {
    const tokens = this.refill();
    if (tokens >= 1) return 0;
    // Whole milliseconds: a fraction can be lost against the clock's value and never pass.
    return Math.ceil(((1 - tokens) / this.refillPerSecond) * 1000);
  }

  /** Resolves with a release function once a request may start. */
  acquire(callId: number, signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      let queue = this.queues.get(callId);
      if (!queue) {
        queue = [];
        this.queues.set(callId, queue);
        this.ring.push(callId);
      }
      const waiter: Waiter = {
        resolve: (release) => {
          signal.removeEventListener('abort', onAbort);
          resolve(release);
        },
        reject,
      };
      const onAbort = () => {
        const q = this.queues.get(callId);
        const i = q ? q.indexOf(waiter) : -1;
        if (q && i >= 0) q.splice(i, 1);
        this.prune(callId);
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      queue.push(waiter);
      void this.pump();
    });
  }

  private prune(callId: number): void {
    const q = this.queues.get(callId);
    if (q && q.length === 0) {
      this.queues.delete(callId);
      this.ring = this.ring.filter((id) => id !== callId);
    }
  }

  private next(): Waiter | undefined {
    for (let n = 0; n < this.ring.length; n++) {
      const idx = (this.turn + n) % this.ring.length;
      const callId = this.ring[idx]!;
      const q = this.queues.get(callId);
      const w = q?.shift();
      if (w) {
        this.turn = idx + 1;
        this.prune(callId);
        return w;
      }
    }
    return undefined;
  }

  private hasWaiters(): boolean {
    return this.ring.length > 0;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.active < this.concurrency && this.hasWaiters()) {
        const wait = Math.max(this.pausedUntil - this.clock.now(), this.bucketWait());
        if (wait > 0) {
          await this.clock.sleep(wait, new AbortController().signal);
          continue;
        }
        const waiter = this.next();
        if (!waiter) break;
        this.active++;
        this.tokens -= 1;
        let released = false;
        waiter.resolve(() => {
          if (released) return;
          released = true;
          this.active--;
          void this.pump();
        });
      }
    } finally {
      this.pumping = false;
    }
  }
}
