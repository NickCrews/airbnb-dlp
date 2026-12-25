/**
 * The fixture suite: replays a recorded fixture through the client and checks
 * the results. It imports nothing runtime-specific, so fixtures.test.ts runs
 * on Node, Bun, Deno and in a browser.
 */
import { createClient } from '../index.ts';
import type { Recording } from '../testing/index.ts';
import { replayTransport } from '../testing/index.ts';
import type { Clock, Outcome, Price, Result, SearchHit } from '../types.ts';

export type Product = 'search' | 'listings' | 'calendars' | 'priceQuotes' | 'reviews';

export interface Fixture {
  product: Product;
  /** A reference area's id, 'missing' for a listing that does not exist, or 'monthly' for stays long enough to be priced by the month. */
  area: string;
  inputs: unknown[];
  recordings: Recording[];
}

export const RECORD_OPTIONS = {
  calendars: { months: 3 },
  reviews: { limit: 30 },
} as const;

/** A clock whose sleeps finish at once and move time forward, so replay is fast and deterministic. */
export function instantClock(startMs: number): Clock {
  let now = startMs;
  return {
    now: () => now,
    async sleep(ms, signal) {
      if (signal.aborted) throw signal.reason;
      now += Math.max(0, ms);
      await Promise.resolve();
    },
  };
}

/** Problems with a fixture file itself: anything that is not a complete recording. */
export function incompleteRecordings(fixture: Fixture): string[] {
  const problems: string[] = [];
  if (!Array.isArray(fixture.recordings) || fixture.recordings.length === 0) problems.push('no recordings');
  for (const [i, r] of (fixture.recordings ?? []).entries()) {
    const where = `recording ${i}`;
    if (typeof r.recordedAt !== 'string' || Number.isNaN(Date.parse(r.recordedAt))) problems.push(`${where}: no recordedAt`);
    const q = r.request;
    if (!q || (q.method !== 'GET' && q.method !== 'POST') || typeof q.url !== 'string' || typeof q.headers !== 'object' || (q.body !== null && typeof q.body !== 'string')) {
      problems.push(`${where}: incomplete request`);
    }
    const s = r.response;
    if (!s || typeof s.status !== 'number' || typeof s.headers !== 'object' || typeof s.body !== 'string') {
      problems.push(`${where}: incomplete response`);
    }
  }
  return problems;
}

/** Result categories a fixture may legitimately contain. */
const EXPECTED_FAILURES = new Set(['NotFound', 'StayUnavailable']);

export async function replayFixture(fixture: Fixture): Promise<{ outcome: Outcome<unknown>; items: unknown[]; problems: string[] }> {
  const problems = incompleteRecordings(fixture).map((p) => `${fixture.product}/${fixture.area}: ${p}`);
  const start = Date.parse(fixture.recordings[0]?.recordedAt ?? '2000-01-01T00:00:00Z');
  const client = createClient({ transport: replayTransport(fixture.recordings), clock: instantClock(start), random: () => 0.5 });
  const inputs = fixture.inputs as never[];
  const batch =
    fixture.product === 'search'
      ? client.search(inputs)
      : fixture.product === 'listings'
        ? client.listings(inputs)
        : fixture.product === 'calendars'
          ? client.calendars(inputs, RECORD_OPTIONS.calendars)
          : fixture.product === 'priceQuotes'
            ? client.priceQuotes(inputs)
            : client.reviews(inputs, RECORD_OPTIONS.reviews);
  const { items, outcome } = await (batch as { all(): Promise<{ items: unknown[]; outcome: Outcome<unknown> }> }).all();
  const label = `${fixture.product}/${fixture.area}`;
  if (outcome.error) problems.push(`${label}: call ended with ${outcome.error.category}: ${outcome.error.message}`);
  if (fixture.product === 'search') {
    if (items.length === 0) problems.push(`${label}: no search hits`);
    for (const { error } of outcome.incomplete) problems.push(`${label}: incomplete: ${error.category}: ${error.message}`);
  } else {
    if (items.length !== fixture.inputs.length) problems.push(`${label}: ${items.length} results for ${fixture.inputs.length} inputs`);
    for (const r of items as { ok: boolean; error?: { category: string; message: string } }[]) {
      if (!r.ok && !EXPECTED_FAILURES.has(r.error!.category)) {
        problems.push(`${label}: ${r.error!.category}: ${r.error!.message}`);
      }
    }
  }
  problems.push(...priceProblems(fixture, items).map((p) => `${label}: ${p}`));
  return { outcome, items, problems };
}

/** Every recorded card has a price, the monthly fixtures' are by the month, and every price line is one the library can name. */
function priceProblems({ product, area }: Fixture, items: unknown[]): string[] {
  const prices: Price[] = [];
  const problems: string[] = [];
  if (product === 'search') {
    const unpriced = (items as SearchHit[]).filter((h) => h.listing.price === null).length;
    if (unpriced > 0) problems.push(`${unpriced} search cards have no parsed price`);
    for (const h of items as SearchHit[]) if (h.listing.price) prices.push(h.listing.price);
  } else if (product === 'priceQuotes') {
    for (const r of items as Result<unknown, Price>[]) if (r.ok) prices.push(r.value);
  }
  if (area === 'monthly') {
    if (prices.length === 0) problems.push('no prices');
    const byStay = prices.filter((p) => p.per !== 'month').length;
    if (byStay > 0) problems.push(`${byStay} prices are not by the month`);
  }
  const unnamed = new Set<string>();
  for (const i of prices.flatMap((p) => p.items)) {
    if (i.type === 'other' || (i.type === 'discount' && i.discountType === null) || (i.type === 'fee' && i.feeType === null)) unnamed.add(i.rawText);
  }
  if (unnamed.size > 0) problems.push(`price lines the library cannot name: ${[...unnamed].map((t) => JSON.stringify(t)).join(', ')}`);
  return problems;
}
