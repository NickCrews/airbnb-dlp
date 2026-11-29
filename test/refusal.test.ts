import { describe, expect, it } from 'vitest';
import { REFUSAL_PAUSES_MS, RefusalGuard, operationOf } from '../src/refusal.ts';
import { Scheduler } from '../src/scheduler.ts';
import { manualClock } from '../src/testing/index.ts';
import type { TraceEvent } from '../src/types.ts';
import { LISTING_JSON, fakeTransport, ok, testClient } from './helpers.ts';

const tick = () => new Promise((r) => setImmediate(r));
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const UNAUTHORIZED = '{"error_code":401,"error_type":"unauthorized","error_message":"Unauthorized"}';

describe('operationOf', () => {
  it('names the GraphQL operation, or the page', () => {
    expect(operationOf('https://www.airbnb.com/api/v3/StaysPdpSections/abc?x=1')).toBe('StaysPdpSections');
    expect(operationOf('https://www.airbnb.com/rooms/123')).toBe('/rooms');
    expect(operationOf('https://www.airbnb.com/?locale=en')).toBe('/');
  });
});

describe('RefusalGuard', () => {
  it('leaves a rejection of an operation that never succeeded as a rejection', () => {
    const g = new RefusalGuard();
    expect(g.rejected('StaysPdpSections', 400, 0, 0, null)).toEqual({ kind: 'rejected' });
  });

  it('treats a 401, or a rejection of an operation that has succeeded, as a refusal', () => {
    expect(new RefusalGuard().rejected('StaysPdpSections', 401, 0, 0, null)).toMatchObject({ kind: 'retry', pauseMs: REFUSAL_PAUSES_MS[0] });
    const g = new RefusalGuard();
    g.succeeded('StaysPdpSections');
    expect(g.rejected('StaysPdpSections', 400, 0, 0, null)).toMatchObject({ kind: 'retry', first: true });
  });

  it('starts one step per pause: requests sent before it wait, later ones escalate, then the client is blocked', () => {
    const g = new RefusalGuard();
    let now = 1000;
    expect(g.rejected('A', 401, 0, now, null)).toMatchObject({ kind: 'retry', pauseMs: REFUSAL_PAUSES_MS[0] });
    // In flight when the pause began.
    expect(g.rejected('A', 401, 500, now, null)).toEqual({ kind: 'retry', pauseMs: null, first: false });
    for (let step = 1; step < REFUSAL_PAUSES_MS.length; step++) {
      now += 1_000_000;
      expect(g.rejected('A', 401, now, now, 0)).toMatchObject({ kind: 'retry', pauseMs: REFUSAL_PAUSES_MS[step] });
    }
    now += 1_000_000;
    const total = REFUSAL_PAUSES_MS.reduce((a, b) => a + b, 0);
    expect(g.rejected('A', 401, now, now, 0)).toEqual({ kind: 'blocked', pausedMs: total });
    // A later call meets the same refusal: blocked at once.
    expect(g.rejected('B', 401, now + 1, now + 1, null)).toEqual({ kind: 'blocked', pausedMs: 0 });
  });

  it('rejects one request when the same operation succeeded for others since it was refused', () => {
    const g = new RefusalGuard();
    g.succeeded('A');
    expect(g.rejected('A', 400, 0, 0, null)).toMatchObject({ kind: 'retry' });
    g.succeeded('A');
    expect(g.rejected('A', 400, 1, 1, 1)).toEqual({ kind: 'rejected' });
  });
});

describe('Scheduler under refusal', () => {
  it('starts no more than perMinute requests in any rolling minute', async () => {
    const clock = manualClock(0);
    const s = new Scheduler(clock, 1000, 100, { perMinute: 3 });
    const starts: number[] = [];
    const signal = new AbortController().signal;
    for (let i = 0; i < 5; i++) void s.acquire(1, signal).then((release) => { starts.push(clock.now()); release(); });
    for (let i = 0; i < 1300; i++) { clock.advance(100); await tick(); }
    expect(starts[2]).toBeLessThan(1000);
    expect(starts[3]).toBeGreaterThanOrEqual(60_000);
    expect(starts).toHaveLength(5);
  });

  it('lowers the per-minute limit below the starts before a refusal, and probes one request at a time', async () => {
    const clock = manualClock(0);
    const s = new Scheduler(clock, 1000, 8, { perMinute: 120 });
    const signal = new AbortController().signal;
    const held: (() => void)[] = [];
    let started = 0;
    for (let i = 0; i < 50; i++) void s.acquire(1, signal).then((release) => { started++; release(); });
    for (let i = 0; i < 100; i++) { clock.advance(10); await tick(); }
    expect(started).toBe(50);
    s.refused(15_000, true);
    expect(s.requestsPerMinute).toBe(40);
    expect(s.isProbing).toBe(true);
    for (let i = 0; i < 3; i++) void s.acquire(1, signal).then((release) => held.push(release));
    // The window holds them for a minute after the first starts, and the pause for 15 s.
    for (let i = 0; i < 70; i++) { clock.advance(1000); await tick(); }
    expect(held).toHaveLength(1);
    s.succeeded();
    held[0]!();
    for (let i = 0; i < 5; i++) { clock.advance(1000); await tick(); }
    expect(held).toHaveLength(3);
  });
});

describe('a client Airbnb refuses with 401', () => {
  it('pauses and carries on when the refusal clears, so every item ends ok', async () => {
    let served = 0;
    let refused = 0;
    const t = fakeTransport(() => {
      if (served >= 5 && refused < 6) {
        refused++;
        return ok(UNAUTHORIZED, 401);
      }
      served++;
      return ok(LISTING_JSON);
    });
    const events: TraceEvent[] = [];
    const { items, outcome } = await testClient(t, { trace: (e) => events.push(e) }).listings(ids(20)).all();
    expect(outcome.error).toBeNull();
    expect(items.every((r) => r.ok)).toBe(true);
    const pauses = events.flatMap((e) => (e.type === 'pace' && e.reason === 'rate-limited' ? [e.pauseMs] : []));
    expect(pauses[0]).toBe(REFUSAL_PAUSES_MS[0]);
  });

  it('ends the call as Blocked once the pauses do not help, quoting the status and body, and a later call stops at its first 401', async () => {
    let served = 0;
    const t = fakeTransport((req) => {
      if (served < 3 || req.url.includes('/rooms/')) {
        served++;
        return ok(LISTING_JSON);
      }
      return ok(UNAUTHORIZED, 401);
    });
    const client = testClient(t);
    const listings = await client.listings(ids(500)).all();
    expect(listings.outcome.error?.category).toBe('Blocked');
    expect(listings.outcome.error?.message).toMatch(/HTTP 401 from .*: \{"error_code":401/);
    expect(listings.outcome.error?.message).toMatch(/after pausing \d+ s/);
    expect(listings.items.filter((r) => !r.ok && r.error.category === 'RequestRejected')).toHaveLength(0);
    // Each step sends about one probe, plus the requests in flight at the first refusal.
    expect(listings.outcome.requests).toBeLessThan(3 + 1 + 8 + REFUSAL_PAUSES_MS.length + 2);

    const calendars = await client.calendars(ids(500)).outcome();
    expect(calendars.error?.category).toBe('Blocked');
    expect(calendars.requests).toBe(1);
  });

  it('leaves a rotated query hash, refused from the first request, as RequestRejected without pausing', async () => {
    const t = fakeTransport(() => ok('{"errors":[{"message":"bad request"}]}', 400));
    const events: TraceEvent[] = [];
    const { items, outcome } = await testClient(t, { trace: (e) => events.push(e) }).listings(ids(5)).all();
    expect(outcome.error).toBeNull();
    expect(items.every((r) => !r.ok && r.error.category === 'RequestRejected')).toBe(true);
    expect(events.some((e) => e.type === 'pace' && e.reason === 'rate-limited')).toBe(false);
    expect(!items[0]!.ok && items[0]!.error.message).toMatch(/^HTTP 400 from .*: \{"errors"/);
  });
});
