/**
 * Verifies that the implementation keeps the library's promises for when
 * Airbnb refuses it: a block ends the call, rate limits are waited out,
 * transient failures are retried a few times and backed off, and budgets,
 * aborts and the trace hold.
 *
 * It does this through the public API alone, answering every request in a test
 * with the same response. So the tests need no knowledge of which requests the
 * implementation sends or in what order, and hold however the repair agent
 * changes it.
 */
import { describe, expect, it } from 'vitest';
import { createClient } from '../index.ts';
import type { ClientOptions, Clock, TraceEvent, TransportResponse } from '../types.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

const START = Date.UTC(2026, 10, 26);

/**
 * Virtual time: sleeps run side by side, as real timers do, and once nothing
 * else is pending, time jumps to the earliest deadline. A timer that is
 * cancelled, such as a request timeout, never moves time.
 */
function virtualClock(): Clock {
  let now = START;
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

/** A client whose transport answers every request with `response`, and the time of each request it sent. */
function everyRequestGets(response: TransportResponse, options: ClientOptions = {}) {
  const clock = virtualClock();
  const sent: number[] = [];
  const client = createClient({
    transport: async (_request, signal) => {
      if (signal.aborted) throw signal.reason;
      sent.push(clock.now());
      return { ...response, headers: { ...response.headers } };
    },
    clock,
    random: () => 0.5,
    ...options,
  });
  return { client, sent };
}

const status = (code: number, headers: Record<string, string> = {}, body = ''): TransportResponse => ({ status: code, headers, body });
const SAFETY_NET = status(401, { 'x-airbnb-safety-net': 'True' }, '{"error_code":401,"error":"authentication_required"}');
const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]!);

describe('a block', () => {
  it.each([
    ['403', status(403, {}, 'Access Denied')],
    ['428', status(428)],
    ['a challenge page with status 200', status(200, {}, '<script src="/_sec/cp_challenge/x.js"></script>')],
  ])('(%s) ends the call at its first request', async (_name, response) => {
    const { client, sent } = everyRequestGets(response, { limits: { concurrency: 1 } });
    const { items, outcome } = await client.listings(ids(20)).all();
    expect(outcome.error?.category).toBe('Blocked');
    expect(outcome.error?.name).toBe('BlockedError');
    expect(sent).toHaveLength(1);
    expect(outcome.requests).toBe(1);
    expect(items.every((r) => !r.ok)).toBe(true);
  });

  it("(Airbnb's safety net) ends the call, and a later call on the same client, at its first request", async () => {
    const { client, sent } = everyRequestGets(SAFETY_NET, { limits: { concurrency: 1 } });
    const first = await client.listings(ids(20)).outcome();
    expect(first.error?.category).toBe('Blocked');
    expect(sent).toHaveLength(1);
    const second = await client.calendars(ids(20)).outcome();
    expect(second.error?.category).toBe('Blocked');
    expect(sent).toHaveLength(2);
  });

  it('ends a search at its first request', async () => {
    const { client, sent } = everyRequestGets(status(403), { limits: { concurrency: 1 } });
    const outcome = await client.search([{ area: { place: 'Anchorage, AK' } }]).outcome();
    expect(outcome.error?.category).toBe('Blocked');
    expect(sent).toHaveLength(1);
  });
});

describe('rate limits', () => {
  it('end the call at once when Retry-After asks for more than a minute', async () => {
    const { client, sent } = everyRequestGets(status(429, { 'retry-after': '600' }), { limits: { concurrency: 1 } });
    const outcome = await client.listings(ids(5)).outcome();
    expect(outcome.error?.category).toBe('Blocked');
    expect(sent).toHaveLength(1);
  });

  it('are waited out for as long as Retry-After asks, a few times at most, then end the call', async () => {
    const { client, sent } = everyRequestGets(status(429, { 'retry-after': '5' }), { limits: { concurrency: 1 } });
    const outcome = await client.listings(ids(5)).outcome();
    expect(outcome.error?.category).toBe('Blocked');
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.length).toBeLessThanOrEqual(5);
    for (const gap of gaps(sent)) expect(gap).toBeGreaterThanOrEqual(5000);
  });
});

describe('transient failures', () => {
  it('are retried a few times at most, backing off, then reported', async () => {
    const { client, sent } = everyRequestGets(status(503, {}, 'oops'));
    const { items } = await client.listings(['1']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('Transient');
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.length).toBeLessThanOrEqual(5);
    for (const gap of gaps(sent)) expect(gap).toBeGreaterThanOrEqual(1000);
  });
});

describe('budgets', () => {
  it('maxRequests caps the requests sent, retries included', async () => {
    const { client, sent } = everyRequestGets(status(503));
    const { items, outcome } = await client.listings(ids(10), { maxRequests: 3 }).all();
    expect(sent.length).toBeLessThanOrEqual(3);
    expect(outcome.requests).toBe(sent.length);
    expect(items).toHaveLength(10);
    expect(items.some((r) => !r.ok && r.error.category === 'BudgetExhausted')).toBe(true);
  });

  it('maxDurationMs stops new requests once it has passed', async () => {
    const { client, sent } = everyRequestGets(status(503));
    await client.listings(ids(10), { maxDurationMs: 10_000 }).outcome();
    expect(sent.length).toBeGreaterThan(0);
    for (const at of sent) expect(at - START).toBeLessThan(10_000);
  });

  it('an aborted signal sends nothing', async () => {
    const { client, sent } = everyRequestGets(status(200));
    const ac = new AbortController();
    ac.abort(new Error('stop'));
    const outcome = await client.listings(ids(3), { signal: ac.signal }).outcome();
    expect(outcome.error?.category).toBe('Aborted');
    expect(sent).toHaveLength(0);
  });
});

describe('the trace', () => {
  it('reports every request the client sends', async () => {
    const events: TraceEvent[] = [];
    const { client, sent } = everyRequestGets(status(503), { trace: (e) => events.push(e) });
    await client.listings(ids(3)).outcome();
    expect(events.filter((e) => e.type === 'request')).toHaveLength(sent.length);
    expect(events.at(-1)).toMatchObject({ type: 'call.end', requests: sent.length });
  });
});
