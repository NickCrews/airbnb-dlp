import { describe, expect, it } from 'vitest';
import { Scheduler } from '../src/scheduler.ts';
import { manualClock } from '../src/testing/index.ts';
import type { Clock } from '../src/types.ts';
import { fakeTransport, ok, testClient } from './helpers.ts';

const tick = () => new Promise((r) => setImmediate(r));
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

/** The most starts in any window of `ms`. */
function mostInWindow(starts: number[], ms: number): number {
  let most = 0;
  for (let i = 0, j = 0; i < starts.length; i++) {
    while (starts[i]! - starts[j]! >= ms) j++;
    most = Math.max(most, i - j + 1);
  }
  return most;
}

/**
 * Virtual time: concurrent sleeps run side by side, as real timers do. Once
 * nothing else is pending, time jumps to the earliest deadline.
 */
function manualTime(): Clock {
  let now = Date.UTC(2026, 10, 26);
  let timers: { at: number; resolve: () => void }[] = [];
  let scheduled = false;
  const fire = () => {
    scheduled = false;
    if (timers.length === 0) return;
    now = Math.max(now, Math.min(...timers.map((t) => t.at)));
    const due = timers.filter((t) => t.at <= now);
    timers = timers.filter((t) => t.at > now);
    for (const t of due) t.resolve();
    schedule();
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      setImmediate(fire);
    }
  };
  return {
    now: () => now,
    sleep: (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const timer = { at: now + Math.max(0, ms), resolve };
        signal.addEventListener('abort', () => {
          timers = timers.filter((t) => t !== timer);
          reject(signal.reason);
        }, { once: true });
        timers.push(timer);
        schedule();
      }),
  };
}

describe('the token bucket', () => {
  it("lets the bucket's capacity through at once, then starts at the refill rate", async () => {
    const clock = manualClock(0);
    const s = new Scheduler(clock, { capacity: 3, refillPerSecond: 1, concurrency: 100 });
    const starts: number[] = [];
    const signal = new AbortController().signal;
    for (let i = 0; i < 6; i++) void s.acquire(1, signal).then((release) => { starts.push(clock.now()); release(); });
    for (let i = 0; i < 100; i++) { clock.advance(100); await tick(); }
    expect(starts).toHaveLength(6);
    // The first three start together, at the first tick.
    expect(new Set(starts.slice(0, 3)).size).toBe(1);
    // Past the capacity, each start waits for a token: one a second.
    for (let i = 3; i < 6; i++) expect(starts[i]!).toBeGreaterThanOrEqual((i - 2) * 1000);
  });

  it("keeps a default client's starts below Airbnb's measured limits", async () => {
    // Airbnb refuses an IP address at about 125 requests of one operation in
    // 12 s and about 1,265 in 300 s, a few percent lower on some IP addresses
    // (research/rate-limit/README.md). A default client stays near two thirds
    // of the first and four fifths of the second.
    const t = fakeTransport(() => ok('{"data":{"node":{"pdpAvailabilityCalendar":{"calendarMonths":[]}}}}'));
    const starts: number[] = [];
    await testClient(t, { clock: manualTime(), trace: (e) => e.type === 'request' && starts.push(e.at) }).calendars(ids(2000)).outcome();
    expect(starts).toHaveLength(2001);
    expect(mostInWindow(starts, 12_000)).toBeLessThanOrEqual(80);
    expect(mostInWindow(starts, 300_000)).toBeLessThanOrEqual(1030);
  });
});
