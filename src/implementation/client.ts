import type { ClientContext } from './call.ts';
import { startBatch, startResultBatch } from './call.ts';
import { DEFAULT_BUCKET_CAPACITY, DEFAULT_BUCKET_REFILL_PER_SECOND, DEFAULT_CONCURRENCY, Scheduler } from './scheduler.ts';
import { systemClock, systemRandom } from '../defaults.ts';
import { DEFAULT_MONTHS, fetchCalendar } from './products/calendar.ts';
import { fetchHost } from './products/hosts.ts';
import { fetchListing } from './products/listing.ts';
import { fetchPriceQuote } from './products/priceQuote.ts';
import { fetchReviews } from './products/reviews.ts';
import { runSearch } from './products/search.ts';
import type { Client, ClientOptions, Transport } from '../types.ts';


function lower(value: number | undefined, ceiling: number, name: string): number {
  if (value === undefined) return ceiling;
  if (!(value > 0)) throw new RangeError(`limits.${name} must be positive`);
  return Math.min(value, ceiling);
}

export function makeCreateClient(defaultTransport: (() => Transport) | null) {
  /** One client holds one request budget. Create one per process. */
  return function createClient(options: ClientOptions = {}): Client {
    const transport = options.transport ?? defaultTransport?.();
    if (!transport) {
      throw new TypeError('this runtime has no default transport: pass createClient({ transport })');
    }
    const clock = options.clock ?? systemClock();
    const refillPerSecond = lower(options.limits?.requestsPerSecond, DEFAULT_BUCKET_REFILL_PER_SECOND, 'requestsPerSecond');
    const concurrency = Math.floor(lower(options.limits?.concurrency, DEFAULT_CONCURRENCY, 'concurrency')) || 1;
    let callIds = 0;
    let requestIds = 0;
    const trace = options.trace;
    const safeTrace: ClientContext['trace'] = trace
      ? (event) => {
          try {
            trace(event);
          } catch {
            // A tracer's failure must not change what the call does.
          }
        }
      : () => {};
    const scheduler = new Scheduler(clock, {
      capacity: DEFAULT_BUCKET_CAPACITY,
      refillPerSecond,
      concurrency,
      onPause: (requestsPerSecond, pauseMs) => safeTrace({ type: 'pace', at: clock.now(), requestsPerSecond, reason: 'rate-limited', pauseMs }),
    });
    const ctx: ClientContext = {
      transport,
      clock,
      random: options.random ?? systemRandom,
      scheduler,
      currency: options.currency ?? 'USD',
      concurrency,
      nextCallId: () => ++callIds,
      nextRequestId: () => ++requestIds,
      trace: safeTrace,
      apiKey: { value: null, pending: null },
    };
    return {
      search: (queries, opts = {}) =>
        startBatch(ctx, 'search', opts, queries, (call, query, emit) => runSearch(ctx, call, query, emit)),
      listings: (ids, opts = {}) => startResultBatch(ctx, 'listings', opts, ids, fetchListing),
      calendars: (ids, opts = {}) =>
        startResultBatch(ctx, 'calendars', opts, ids, (call, id) => fetchCalendar(call, id, opts.months ?? DEFAULT_MONTHS)),
      priceQuotes: (stays, opts = {}) => startResultBatch(ctx, 'priceQuotes', opts, stays, fetchPriceQuote),
      reviews: (ids, opts = {}) =>
        startResultBatch(ctx, 'reviews', opts, ids, (call, id) => fetchReviews(call, id, opts.limit ?? 'all')),
      hosts: (ids, opts = {}) => startResultBatch(ctx, 'hosts', opts, ids, (call, id) => fetchHost(call, id, opts.limit ?? 'all')),
    };
  };
}
