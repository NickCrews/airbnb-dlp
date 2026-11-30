import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Scheduler } from '../src/scheduler.ts';
import { manualClock } from '../src/testing/index.ts';
import type { Clock } from '../src/types.ts';
import { LISTING_JSON, fakeTransport, ok, testClient } from './helpers.ts';

const tick = () => new Promise((r) => setImmediate(r));
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
/** The safety net's response, as recorded from a GitHub runner. */
const SAFETY_NET = {
  status: 401,
  headers: { 'x-airbnb-safety-net': 'True', 'content-type': 'application/json;charset=utf-8' },
  body: '{"error_code":401,"error":"authentication_required","error_message":"Please login to continue.","redirect_url":"/login?safety-net=true"}',
};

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
  it("lets the bucket's capacity through at the pace, then starts at the refill rate", async () => {
    const clock = manualClock(0);
    const s = new Scheduler(clock, 1000, 100, { bucket: { capacity: 3, refillPerSecond: 1 } });
    const starts: number[] = [];
    const signal = new AbortController().signal;
    for (let i = 0; i < 6; i++) void s.acquire(1, signal).then((release) => { starts.push(clock.now()); release(); });
    for (let i = 0; i < 100; i++) { clock.advance(100); await tick(); }
    expect(starts).toHaveLength(6);
    expect(starts[2]).toBeLessThan(500);
    // Past the capacity, each start waits for a token: one a second.
    for (let i = 3; i < 6; i++) expect(starts[i]!).toBeGreaterThanOrEqual((i - 2) * 1000);
  });

  it("keeps a default client's starts below each window of the rate-limit model, by the contract's margin", async () => {
    const { paceMargin } = JSON.parse(readFileSync(new URL('../contract/sustained-load.json', import.meta.url), 'utf8')) as { paceMargin: number };
    const { windows } = JSON.parse(readFileSync(new URL('../research/rate-limit/model.json', import.meta.url), 'utf8')) as {
      windows: { seconds: number; limit: number; tolerance: number }[];
    };
    // Calendars, whose small responses keep 2,000 requests fast.
    const t = fakeTransport(() => ok('{"data":{"node":{"pdpAvailabilityCalendar":{"calendarMonths":[]}}}}'));
    const starts: number[] = [];
    await testClient(t, { clock: manualTime(), trace: (e) => e.type === 'request' && starts.push(e.at) }).calendars(ids(2000)).outcome();
    expect(starts).toHaveLength(2001);
    for (const { seconds, limit, tolerance } of windows) {
      let most = 0;
      for (let i = 0, j = 0; i < starts.length; i++) {
        while (starts[i]! - starts[j]! >= seconds * 1000) j++;
        most = Math.max(most, i - j + 1);
      }
      // The lowest the limit has been seen to be, less the margin.
      expect(most, `starts in ${seconds} s`).toBeLessThanOrEqual(limit * (1 - tolerance) * paceMargin);
    }
  });
});

describe("Airbnb's safety net (HTTP 401)", () => {
  it('ends the call as Blocked at the first 401, quoting the response', async () => {
    let served = 0;
    const t = fakeTransport(() => (served++ < 3 ? ok(LISTING_JSON) : SAFETY_NET));
    const { items, outcome } = await testClient(t, { limits: { concurrency: 1 } }).listings(ids(500)).all();
    expect(outcome.error?.category).toBe('Blocked');
    expect(outcome.error?.message).toMatch(/^refused: HTTP 401 from .*: \{"error_code":401,"error":"authentication_required"/);
    expect(items.filter((r) => !r.ok && r.error.category === 'RequestRejected')).toHaveLength(0);
    // The homepage, three listings, then the refused one.
    expect(outcome.requests).toBe(5);
  });

  it('ends a later call on the same client at its first request', async () => {
    let served = 0;
    const t = fakeTransport(() => (served++ < 3 ? ok(LISTING_JSON) : SAFETY_NET));
    const client = testClient(t, { limits: { concurrency: 1 } });
    await client.listings(ids(10)).outcome();
    const calendars = await client.calendars(ids(500)).outcome();
    expect(calendars.error?.category).toBe('Blocked');
    expect(calendars.requests).toBe(1);
  });
});

describe('other rejections', () => {
  it('leave a rotated query hash as RequestRejected per item, quoting the response', async () => {
    const t = fakeTransport(() => ok('{"errors":[{"message":"bad request"}]}', 400));
    const { items, outcome } = await testClient(t).listings(ids(5)).all();
    expect(outcome.error).toBeNull();
    expect(items.every((r) => !r.ok && r.error.category === 'RequestRejected')).toBe(true);
    expect(!items[0]!.ok && items[0]!.error.message).toMatch(/^HTTP 400 from .*: \{"errors"/);
  });
});
