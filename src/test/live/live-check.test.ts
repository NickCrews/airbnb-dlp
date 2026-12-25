/**
 * The live check: runs every product against airbnb.com through one client
 * at the library's defaults, and checks that the library still works. A pace
 * Airbnb refuses fails it, like a response the parsers misread.
 *
 * The tests run in order and share what earlier ones fetched: a search's
 * listings are sampled for the listing, calendar, price-quote and review
 * checks. Each test that sends requests caps them with `maxRequests`. Once
 * Airbnb blocks the run, nothing more is sent and every later test is
 * skipped, so the block is the one failure reported.
 *
 * A failing test's assertion message goes into the issue it files, so it
 * holds names and counts written here, never text from a response.
 *
 * @module-tag network
 */
import { afterAll, describe, expect, it } from 'vitest';
import { REFERENCE_AREAS, referenceArea, type ReferenceArea } from '../../../contract/reference-areas.ts';
import { addDays, safeToday } from '../../dates.ts';
import type { BBox, Calendar, Listing, Outcome, Price, PropertyType, Result, Reviews, SearchHit, SearchQuery, Stay } from '../../types.ts';
import { checkAmenities } from './amenities.ts';
import { checkPricesAddUp } from './prices.ts';
import { checkRepliesSent, checkReviewCounts } from './reviews.ts';
import { call, expectCompleted, errorCounts, fillRateHistory, lib, log, newClient, oneLine, recordings, saveRecordings, sampleEvenly, share, skipAfterBlock, writeNotice, writeOutput } from './harness.ts';
import { closedSetNotices, fillFloor, fillRates, MIN_SAMPLE, sampleShare } from './listing-fields.ts';

const startedAt = new Date().toISOString();
const today = safeToday(Date.now());
const client = newClient();
skipAfterBlock();
afterAll(saveRecordings);

/** Prices outside this range, in USD a night, are misparsed. */
const NIGHTLY_USD = { min: 10, max: 20_000 };
/** Listings sampled from each area's search for the listing checks. */
const PER_AREA = 8;

/** Whether a point is inside a box, which may cross the antimeridian. */
function inBox(box: BBox, lat: number, lng: number): boolean {
  if (lat < box.south || lat > box.north) return false;
  return box.west <= box.east ? lng >= box.west && lng <= box.east : lng >= box.west || lng <= box.east;
}

/** About what a price comes to per night, close enough to tell a misparsed one. */
const perNight = (p: Price): number => (p.per === 'month' ? p.perMonth.amount / 30 : p.total.amount / p.nights);

const pad = (box: BBox, deg: number): BBox => ({ south: box.south - deg, north: box.north + deg, west: box.west - deg, east: box.east + deg });
const nightlyOutside = (amount: number) => amount < NIGHTLY_USD.min || amount > NIGHTLY_USD.max;
const ok = <I, T>(items: Result<I, T>[]) => items.flatMap((r) => (r.ok ? [r.value] : []));

/** Searched in full, so the coverage audit has a complete set to check against. */
const fullArea = referenceArea('brewster-county-tx');
const hitsByArea = new Map<string, SearchHit[]>();
const sampledIds = (area: ReferenceArea) => sampleEvenly(hitsByArea.get(area.id) ?? [], PER_AREA).map((h) => h.listing.id);

describe.each([fullArea, ...REFERENCE_AREAS.filter((a) => a !== fullArea)])('search: $id', (area) => {
  const full = area === fullArea;
  let hits: SearchHit[] = [];

  it(full ? 'searches the whole area, in at most 43 requests' : 'searches one price band, in at most 9 requests', async () => {
    // Other areas search one price band, enough to reach their minimum count with few requests.
    const query: SearchQuery = full ? { area: { bbox: area.bbox } } : { area: { bbox: area.bbox }, price: { per: 'night', min: 100, max: 200 } };
    const search = await call(`search.${area.id}`, () => client.search([query], { maxRequests: full ? 43 : 9 }));
    hits = search.items;
    hitsByArea.set(area.id, hits);
    expectCompleted([`search.${area.id}`, search.outcome]);
    // A partly searched area may run out of requests; the fully searched one must cover all of it.
    const cutShort = search.outcome.incomplete.filter((i) => full || i.error.category !== 'BudgetExhausted');
    expect(cutShort.map((i) => i.error.category), 'parts of the area the search did not cover').toEqual([]);
  });

  it(`finds at least ${area.minListings} listings`, () => {
    expect(hits.length).toBeGreaterThanOrEqual(area.minListings);
  });

  it('places every listing inside the area', ({ skip }) => {
    if (hits.length === 0) skip('no listings');
    const outside = hits.filter((h) => h.listing.location && !inBox(pad(area.bbox, 0.01), h.listing.location.lat, h.listing.location.lng));
    expect(outside.length, 'listings outside the area').toBe(0);
  });

  it('parses a price on at least 90% of cards', ({ skip }) => {
    if (hits.length === 0) skip('no listings');
    expect(share(hits, (h) => h.listing.price !== null), 'share of cards with a parsed price').toBeGreaterThanOrEqual(0.9);
  });

  it(`parses nightly prices between $${NIGHTLY_USD.min} and $${NIGHTLY_USD.max}`, () => {
    const bad = hits.filter((h) => h.listing.price !== null && nightlyOutside(perNight(h.listing.price)));
    expect(bad.length, 'nightly prices outside the range').toBe(0);
  });
});

describe('coverage', () => {
  it('the whole-area search misses at most 5% of the listings that small searches inside it find', async ({ skip }) => {
    const found = new Set((hitsByArea.get(fullArea.id) ?? []).map((h) => h.listing.id));
    const centres = sampleEvenly((hitsByArea.get(fullArea.id) ?? []).filter((h) => h.listing.location), 3);
    let seen = 0;
    let missed = 0;
    const calls: [string, Outcome<SearchQuery>][] = [];
    for (const centre of centres) {
      const { lat, lng } = centre.listing.location!;
      const box = { south: lat - 0.005, north: lat + 0.005, west: lng - 0.01, east: lng + 0.01 };
      const result = await call('coverage', () => client.search([{ area: { bbox: box } }], { maxRequests: 1 }));
      calls.push(['coverage', result.outcome]);
      // A box with more listings than one request covers says nothing about what the full search missed.
      if (result.outcome.error || result.outcome.incomplete.length > 0) continue;
      for (const hit of result.items) {
        if (!hit.listing.location || !inBox(fullArea.bbox, hit.listing.location.lat, hit.listing.location.lng)) continue;
        seen++;
        if (!found.has(hit.listing.id)) missed++;
      }
    }
    expectCompleted(...calls);
    if (seen === 0) skip('no small search covered its box');
    expect(missed / seen, `${missed} of ${seen} listings missed`).toBeLessThanOrEqual(0.05);
  });
});

/**
 * Filters whose effect the library can read back, from the search cards or
 * from the listing pages. Each searches the whole dense area in a narrow price
 * band: enough listings for every filter, few enough for a page or two.
 */
const FILTERS: { name: string; query: Partial<SearchQuery>; card?: (h: SearchHit) => boolean; page?: (l: Listing) => boolean }[] = [
  {
    name: 'price',
    query: { price: { per: 'night', min: 100, max: 110 } },
    // Card totals include listed fees such as resort fees, so the per-night total can sit above the band.
    card: (h) => {
      if (h.listing.price === null) return true;
      const n = perNight(h.listing.price);
      return n >= 80 && n <= 200;
    },
  },
  // Three-bedroom homes are rare in the cheap band, so this filter uses a higher one.
  { name: 'minBedrooms', query: { minBedrooms: 3, price: { per: 'night', min: 250, max: 260 } }, page: (l) => l.bedrooms?.count == null || l.bedrooms.count >= 3 },
  { name: 'propertyGroups', query: { propertyGroups: ['apartment'] }, page: (l) => l.propertyType === null || new Set<PropertyType>(['apartment', 'condominium', 'serviced_apartment', 'loft']).has(l.propertyType) },
  // Neither is in Airbnb's filter panel, so this also checks that search filters on amenities the panel lacks.
  { name: 'amenities', query: { amenities: ['dishwasher', 'stove'] }, page: (l) => ['dishwasher', 'stove'].every((id) => l.amenities?.some((a) => a.id === id && a.available)) },
];

describe.each(FILTERS)('filter: $name', (filter) => {
  const dense = REFERENCE_AREAS.find((a) => a.kind === 'dense')!;
  let hits: SearchHit[] = [];

  it('returns listings, in at most 3 requests', async () => {
    const query: SearchQuery = { area: { bbox: dense.bbox }, price: { per: 'night', min: 100, max: 105 }, ...filter.query };
    const search = await call(`filter.${filter.name}`, () => client.search([query], { maxRequests: 3 }));
    hits = search.items;
    expectCompleted([`filter.${filter.name}`, search.outcome]);
    expect(hits.length, 'listings found').toBeGreaterThan(0);
  });

  it.runIf(filter.card)('every search card satisfies it', () => {
    const bad = hits.filter((h) => !filter.card!(h));
    expect(bad.length, `cards of ${hits.length} that do not satisfy the filter`).toBe(0);
  });

  it.runIf(filter.page)('sampled listing pages satisfy it, in at most 2 requests', async ({ skip }) => {
    if (hits.length === 0) skip('no listings');
    const ids = sampleEvenly(hits, 2).map((h) => h.listing.id);
    const pages = await call(`filter.${filter.name}.pages`, () => client.listings(ids, { maxRequests: 2 }));
    expectCompleted([`filter.${filter.name}.pages`, pages.outcome]);
    const bad = ok(pages.items).filter((l) => !filter.page!(l)).map((l) => l.id);
    expect(bad, 'listings that do not satisfy the filter').toEqual([]);
  });
});

const listingsByArea = new Map<string, Listing[]>();
const listings = () => [...listingsByArea.values()].flat();

describe('listings', () => {
  const results: Result<string, Listing>[] = [];

  it(`fetches ${PER_AREA} sampled listings in each area, in at most ${PER_AREA} requests each`, async () => {
    const calls: [string, Outcome<string>][] = [];
    for (const area of REFERENCE_AREAS) {
      const fetched = await call(`listings.${area.id}`, () => client.listings(sampledIds(area), { maxRequests: PER_AREA }));
      results.push(...fetched.items);
      listingsByArea.set(area.id, ok(fetched.items));
      calls.push([`listings.${area.id}`, fetched.outcome]);
    }
    expectCompleted(...calls);
  });

  it('parses at least 87.5% of them', ({ skip }) => {
    if (results.length === 0) skip('nothing fetched');
    expect(share(results, (r) => r.ok), `share parsed; failures: ${errorCounts(results)}`).toBeGreaterThanOrEqual(0.875);
  });

  it.for(REFERENCE_AREAS)('places each listing in $id inside its area', (area) => {
    const box = pad(area.bbox, 0.01);
    const outside = (listingsByArea.get(area.id) ?? []).filter((l) => l.location && !inBox(box, l.location.lat, l.location.lng));
    expect(outside.map((l) => l.id), 'listings whose page places them outside the area').toEqual([]);
  });
});

/** Two listings from each area, for the calendar, price-quote and review checks. */
const twoPerArea = () => REFERENCE_AREAS.flatMap((area) => sampledIds(area).slice(0, 2));
let calendars: Result<string, Calendar>[] = [];

describe('calendars', () => {
  it('fetches two listings’ calendars from each area, in at most 8 requests', async () => {
    const fetched = await call('calendars', () => client.calendars(twoPerArea(), { maxRequests: 8 }));
    calendars = fetched.items;
    expectCompleted(['calendars', fetched.outcome]);
  });

  it('parses at least 87.5% of them', ({ skip }) => {
    if (calendars.length === 0) skip('nothing fetched');
    expect(share(calendars, (r) => r.ok), `share parsed; failures: ${errorCounts(calendars)}`).toBeGreaterThanOrEqual(0.875);
  });

  it('covers no day before today or past the next 12 months', () => {
    const last = addDays(today, 12 * 31 + 2);
    const bad = ok(calendars).filter((c) => c.days.some((d) => d.date < today || d.date > last));
    expect(bad.map((c) => c.id), 'calendars with days outside the range').toEqual([]);
  });

  it('has at least 300 days', () => {
    const short = ok(calendars).filter((c) => c.days.length < 300);
    expect(short.map((c) => `${c.id}: ${c.days.length} days`)).toEqual([]);
  });
});

let quotes: Result<Stay, Price>[] = [];

describe('price quotes', () => {
  it('quotes the first bookable stay of each calendar, in at most 8 requests', async () => {
    const stays: Stay[] = [];
    for (const calendar of ok(calendars)) {
      const first = lib.bookableStays(calendar, addDays(today, 2))[Symbol.iterator]().next();
      if (!first.done) stays.push(first.value);
    }
    const fetched = await call('priceQuotes', () => client.priceQuotes(stays, { maxRequests: 8 }));
    quotes = fetched.items;
    expectCompleted(['priceQuotes', fetched.outcome]);
  });

  it('parses at least 75% of them', ({ skip }) => {
    if (quotes.length === 0) skip('nothing fetched');
    expect(share(quotes, (r) => r.ok), `share parsed; failures: ${errorCounts(quotes)}`).toBeGreaterThanOrEqual(0.75);
  });

  it(`comes to between $${NIGHTLY_USD.min} and $${NIGHTLY_USD.max} a night`, () => {
    const bad = quotes.flatMap((r) => {
      if (!r.ok) return [];
      const nightly = perNight(r.value);
      return nightlyOutside(nightly) ? [`${r.input.id}: ${nightly.toFixed(2)}`] : [];
    });
    expect(bad, 'quotes outside the range').toEqual([]);
  });
});

let monthlyHits: SearchHit[] = [];
let monthlyQuotes: Result<Stay, Price>[] = [];
const cardPrices = (hits: SearchHit[]) => hits.flatMap((h) => (h.listing.price ? [h.listing.price] : []));

/** The library takes 28 nights as the shortest stay Airbnb prices by the month, so these search on both sides of it. */
describe('monthly prices', () => {
  const checkIn = addDays(today, 60);
  const checkOut = addDays(checkIn, 28);

  it('searches for a 28-night stay, in at most 3 requests', async () => {
    const { bbox } = referenceArea('austin-tx');
    const query: SearchQuery = { area: { bbox }, stay: { checkIn, checkOut }, price: { per: 'month', min: 3000, max: 4500 } };
    const search = await call('search.monthly', () => client.search([query], { maxRequests: 3 }));
    monthlyHits = search.items;
    expectCompleted(['search.monthly', search.outcome]);
    expect(monthlyHits.length, 'listings found').toBeGreaterThan(0);
  });

  it('finds 27-night stays by their price per night, in at most 2 requests', async () => {
    const { bbox } = referenceArea('austin-tx');
    const query: SearchQuery = { area: { bbox }, stay: { checkIn, checkOut: addDays(checkIn, 27) }, price: { per: 'night', min: 100, max: 105 } };
    const search = await call('search.27-nights', () => client.search([query], { maxRequests: 2 }));
    expectCompleted(['search.27-nights', search.outcome]);
    const prices = cardPrices(search.items);
    expect(prices.length, 'cards with a price').toBeGreaterThan(0);
    expect(prices.filter((p) => p.per !== 'stay').length, 'cards priced by the month').toBe(0);
  });

  it('quotes two of the results, in at most 2 requests', async ({ skip }) => {
    if (monthlyHits.length === 0) skip('no listings');
    const stays = monthlyHits.slice(0, 2).map((h) => ({ id: h.listing.id, checkIn, checkOut }));
    const fetched = await call('priceQuotes.monthly', () => client.priceQuotes(stays, { maxRequests: 2 }));
    monthlyQuotes = fetched.items;
    expectCompleted(['priceQuotes.monthly', fetched.outcome]);
  });

  it('parses a monthly price on at least 90% of cards', ({ skip }) => {
    if (monthlyHits.length === 0) skip('no listings');
    expect(share(monthlyHits, (h) => h.listing.price?.per === 'month'), 'share of cards with a monthly price').toBeGreaterThanOrEqual(0.9);
  });

  it('quotes by the month', ({ skip }) => {
    // A listing can be booked between the search and the quote.
    const answered = monthlyQuotes.filter((r) => r.ok || r.error.category !== 'StayUnavailable');
    if (answered.length === 0) skip('no stay was available');
    expect(answered.map((r) => (r.ok ? r.value.per : r.error.category))).toEqual(answered.map(() => 'month'));
  });

  it(`comes to between $${NIGHTLY_USD.min} and $${NIGHTLY_USD.max} a night`, () => {
    expect([...cardPrices(monthlyHits), ...ok(monthlyQuotes)].filter((p) => nightlyOutside(perNight(p))), 'prices outside the range').toEqual([]);
  });
});

let reviews: Result<string, Reviews>[] = [];
const eachReview = () => ok(reviews).flatMap((r) => r.reviews);

describe('reviews', () => {
  it('fetches up to 24 reviews of two listings from each area, in at most 8 requests', async () => {
    const fetched = await call('reviews', () => client.reviews(twoPerArea(), { limit: 24, maxRequests: 8 }));
    reviews = fetched.items;
    expectCompleted(['reviews', fetched.outcome]);
  });

  it('parses at least 87.5% of them', ({ skip }) => {
    if (reviews.length === 0) skip('nothing fetched');
    expect(share(reviews, (r) => r.ok), `share parsed; failures: ${errorCounts(reviews)}`).toBeGreaterThanOrEqual(0.875);
  });

  it('returns reviews, and totals that agree with them', ({ skip }) => {
    if (ok(reviews).length === 0) skip('nothing parsed');
    const failures = checkReviewCounts(ok(reviews));
    if (failures.length > 0) expect.fail(failures.map((f) => f.message).join('; '));
  });

  it('Airbnb still sends the field that holds the host’s reply', ({ skip }) => {
    if (eachReview().length === 0) skip('no reviews to judge');
    const failures = checkRepliesSent(recordings());
    if (failures.length > 0) expect.fail(failures.map((f) => f.message).join('; '));
  });

  it('dates no review in the future', () => {
    const tomorrow = Date.now() + 86_400_000;
    const bad = ok(reviews).filter((r) => r.reviews.some((v) => Date.parse(v.createdAt) > tomorrow));
    expect(bad.map((r) => r.id), 'listings with reviews dated in the future').toEqual([]);
  });

  it.for([
    ['rating', 0.9],
    ['text', 0.9],
    ['language', 0.9],
    ['highlight', 0.75],
  ] as const)('gives the %s of at least %d of them', ([field, floor], { skip }) => {
    if (eachReview().length === 0) skip('nothing fetched');
    expect(share(eachReview(), (r) => r[field] !== null), `share of reviews with a ${field}`).toBeGreaterThanOrEqual(floor);
  });

  it('rates every review from 1 to 5 stars', () => {
    const bad = eachReview().filter((r) => r.rating !== null && (r.rating < 1 || r.rating > 5));
    expect(bad.map((r) => r.id), 'reviews with a rating outside 1 to 5').toEqual([]);
  });
});

/**
 * The lowest share of sampled listings that may have each field until a
 * baseline of earlier runs exists. A field without one is checked against its
 * baseline only.
 */
const STARTING_FILL: Record<string, number | undefined> = {
  location: 0.9,
  roomType: 0.9,
  guestCapacity: 0.9,
  host: 0.9,
  photoUrls: 0.9,
  amenities: 0.9,
  namedAmenities: 0.9,
  beds: 0.75,
  bathrooms: 0.9,
  propertyType: undefined,
  locationSubtitle: 0.9,
  locationVerified: 0.9,
  // Of entire homes, leaving out campsites, tents and RVs, which have no bedroom line.
  bedroomsOfEntireHomes: 0.9,
};

describe('fill rates', () => {
  let rates: Record<string, number> = {};
  const history = fillRateHistory();

  it('are recorded for later runs’ baselines', () => {
    rates = fillRates(listings());
    // A run blocked earlier skips this test, so its rates never enter a baseline.
    writeOutput('fill-rates.json', { startedAt, rates });
  });

  it.for(Object.keys(STARTING_FILL))('%s is filled at least as often as its baseline or starting bar', (field, { skip }) => {
    const rate = rates[field];
    if (rate === undefined || Number.isNaN(rate)) skip(`fewer than ${MIN_SAMPLE} listings to judge`);
    const bar = fillFloor(field, STARTING_FILL[field], history);
    if (!bar) skip('no starting bar, and no baseline yet');
    expect(rate, `fill rate against the ${bar!.from}`).toBeGreaterThanOrEqual(bar!.floor);
  });

  it('marks between 10% and 90% of locations exact: either extreme is a misread field', ({ skip }) => {
    const share = sampleShare(listings().filter((l) => l.location?.exact != null), (l) => l.location!.exact === true);
    if (Number.isNaN(share)) skip(`fewer than ${MIN_SAMPLE} listings to judge`);
    expect(share).toBeGreaterThanOrEqual(0.1);
    expect(share).toBeLessThanOrEqual(0.9);
  });
});

describe('registration', () => {
  // Nearly every listing in Anchorage shows a registration, so a parser that stops finding them shows as a drop well below half.
  it('finds a registration on at least half of the sampled listings in anchorage-ak', ({ skip }) => {
    const counted = listingsByArea.get('anchorage-ak') ?? [];
    if (counted.length < MIN_SAMPLE) skip(`fewer than ${MIN_SAMPLE} listings to judge`);
    expect(share(counted, (l) => l.registration !== null), `share of ${counted.length} listings`).toBeGreaterThanOrEqual(0.5);
  });
});

describe('closed sets', () => {
  /**
   * A value the library maps to null is a notice, not a failure: a new
   * wording of a value we have accounted for is a parser fix, but a new value
   * changes the public contract and waits for the maintainer, and the run
   * should not stay red meanwhile.
   */
  it('files each listing field, price line item or review highlight value we haven’t accounted for as a notice', () => {
    const prices = [
      ...cardPrices([...[...hitsByArea.values()].flat(), ...monthlyHits]),
      ...ok(quotes),
      ...ok(monthlyQuotes),
    ];
    for (const notice of closedSetNotices(listings(), prices, eachReview())) writeNotice(notice);
  });
});

describe('amenities', () => {
  // The filter panel comes with every search response, so this costs no requests.
  it('Airbnb’s filter panel still offers every amenity id search sends', () => {
    const { failures, notices } = checkAmenities(recordings());
    for (const notice of notices) writeNotice(notice);
    if (failures.length > 0) expect.fail(failures.map((f) => f.message).join('; '));
  });
});

describe('prices', () => {
  /**
   * Read straight from the recorded responses rather than the library's
   * output, so it tests Airbnb's data and not the parser.
   */
  it('every price Airbnb sent has one nights or monthly line, and its lines add up to the displayed amount', () => {
    const failures = checkPricesAddUp(recordings());
    for (const f of failures) if (f.detail) log(`  prices: ${oneLine(f.detail)}`);
    if (failures.length > 0) expect.fail(failures.map((f) => f.message).join('; '));
  });
});

describe('sustained load', { tags: ['heavy'] }, () => {
  /**
   * A batch the size callers run, well past the volume at which Airbnb
   * refuses an IP address that goes too fast: a new default client searches
   * an area, then fetches the listing and the calendar of each of its first
   * 500 listings, about 1,100 requests. Only exchanges other than a 200 are
   * logged and recorded.
   */
  const area = referenceArea('anchorage-ak');
  const IDS = 500;
  const sustained = newClient(true);
  let ids: string[] = [];
  let started = 0;
  let requests = 0;

  const allOkOrNotFound = (items: Result<string, unknown>[]) => items.filter((r) => !r.ok && r.error.category !== 'NotFound');

  it(`searches ${area.id} for ${IDS} listings, in at most 150 requests`, async () => {
    started = Date.now();
    const search = await call('sustained.search', () => sustained.search([{ area: { bbox: area.bbox } }], { maxRequests: 150 }));
    requests += search.outcome.requests;
    ids = [...new Set(search.items.map((h) => h.listing.id))].slice(0, IDS);
    expectCompleted(['sustained.search', search.outcome]);
    expect(ids.length, 'listings found').toBe(IDS);
  });

  it('fetches every listing, in at most 520 requests', async () => {
    const fetched = await call('sustained.listings', () => sustained.listings(ids, { maxRequests: 520 }));
    requests += fetched.outcome.requests;
    expectCompleted(['sustained.listings', fetched.outcome]);
    const failed = allOkOrNotFound(fetched.items);
    expect(failed.length, `listings failed: ${errorCounts(failed)}`).toBe(0);
  });

  it('fetches every calendar, in at most 520 requests', async () => {
    const fetched = await call('sustained.calendars', () => sustained.calendars(ids, { maxRequests: 520 }));
    requests += fetched.outcome.requests;
    expectCompleted(['sustained.calendars', fetched.outcome]);
    const failed = allOkOrNotFound(fetched.items);
    expect(failed.length, `calendars failed: ${errorCounts(failed)}`).toBe(0);
  });

  it('runs at 3 requests a second or faster', () => {
    const seconds = (Date.now() - started) / 1000;
    log(`sustained: ${requests} requests in ${seconds.toFixed(0)} s, ${(requests / seconds).toFixed(2)} a second`);
    expect(requests / seconds, `${requests} requests in ${seconds.toFixed(0)} s`).toBeGreaterThanOrEqual(3);
  });
});

