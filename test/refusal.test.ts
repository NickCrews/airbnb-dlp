import { describe, expect, it } from 'vitest';
import { Scheduler } from '../src/scheduler.ts';
import { manualClock } from '../src/testing/index.ts';
import { LISTING_JSON, fakeTransport, ok, testClient } from './helpers.ts';

const tick = () => new Promise((r) => setImmediate(r));
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
/** The safety net's response, as recorded from a GitHub runner. */
const SAFETY_NET = {
  status: 401,
  headers: { 'x-airbnb-safety-net': 'True', 'content-type': 'application/json;charset=utf-8' },
  body: '{"error_code":401,"error":"authentication_required","error_message":"Please login to continue.","redirect_url":"/login?safety-net=true"}',
};

describe('the token bucket', () => {
  it('lets a burst through at the pace, then starts at the refill rate', async () => {
    const clock = manualClock(0);
    const s = new Scheduler(clock, 1000, 100, { bucket: { burst: 3, sustained: 1 } });
    const starts: number[] = [];
    const signal = new AbortController().signal;
    for (let i = 0; i < 6; i++) void s.acquire(1, signal).then((release) => { starts.push(clock.now()); release(); });
    for (let i = 0; i < 100; i++) { clock.advance(100); await tick(); }
    expect(starts).toHaveLength(6);
    expect(starts[2]).toBeLessThan(500);
    // Past the burst, each start waits for a token: one a second.
    for (let i = 3; i < 6; i++) expect(starts[i]!).toBeGreaterThanOrEqual((i - 2) * 1000);
  });

  it('holds a default client to a burst of 60, then 4 requests a second', async () => {
    const t = fakeTransport(() => ok(LISTING_JSON));
    const starts: number[] = [];
    await testClient(t, { trace: (e) => e.type === 'request' && starts.push(e.at) }).listings(ids(300)).outcome();
    // No window of n starts is shorter than a full bucket allows.
    for (const n of [61, 100, 200, 300]) {
      for (let i = n - 1; i < starts.length; i++) expect(starts[i]! - starts[i - n + 1]!).toBeGreaterThanOrEqual(((n - 60) / 4) * 1000 - 1);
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
