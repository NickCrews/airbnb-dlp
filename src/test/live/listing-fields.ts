/**
 * How the live check judges the fields of sampled listings, the line items of
 * prices and the highlights of reviews: fill rates and their rolling baseline, and values outside a
 * closed set. Pure functions, unit-tested in listing-fields.test.ts.
 */
import type { Finding } from './finding.ts';
import type { LineItem, Listing, Price, PropertyType, Review } from '../../types.ts';

/** Below this many listings a share says too little to judge, so it is left out. */
export const MIN_SAMPLE = 5;

/** Share of listings that pass a test, or NaN for fewer than MIN_SAMPLE listings. */
export function sampleShare(listings: Listing[], has: (l: Listing) => boolean): number {
  return listings.length < MIN_SAMPLE ? NaN : listings.filter(has).length / listings.length;
}

/** Campsites, tents and RVs have no bedroom line on Airbnb. */
export const OUTDOOR_TYPES = new Set<PropertyType>(['campsite', 'tent', 'rv']);

/** Whether each field the fill rates track has a value. */
export const FILLED: Record<string, (l: Listing) => boolean> = {
  location: (l) => l.location !== null,
  roomType: (l) => l.roomType !== null,
  guestCapacity: (l) => l.guestCapacity !== null,
  host: (l) => l.host !== null,
  // The benchmark's base arm runs this on a library that may not have the field.
  hosts: (l) => l.hosts?.length > 0,
  photoUrls: (l) => l.photoUrls.length > 0,
  amenities: (l) => l.amenities != null,
  // Airbnb renumbering its amenities would leave the list intact and the names null.
  namedAmenities: (l) => l.amenities?.some((a) => a.id !== null) ?? false,
  beds: (l) => l.beds !== null,
  bathrooms: (l) => l.bathrooms?.count != null,
  propertyType: (l) => l.propertyType !== null,
  locationSubtitle: (l) => l.location?.subtitle != null,
  locationVerified: (l) => l.location?.verified != null,
};

/** Field name to share of listings with a value; NaN when too few listings count. */
export function fillRates(listings: Listing[]): Record<string, number> {
  const rates: Record<string, number> = {};
  for (const [field, has] of Object.entries(FILLED)) rates[field] = sampleShare(listings, has);
  const entireHomes = listings.filter((l) => l.roomType === 'entire_home' && !(l.propertyType !== null && OUTDOOR_TYPES.has(l.propertyType)));
  rates['bedroomsOfEntireHomes'] = sampleShare(entireHomes, (l) => l.bedrooms?.count != null);
  return rates;
}

/** Days of earlier runs the baseline averages. */
export const BASELINE_DAYS = 14;
/** How far below its baseline a fill rate may fall. */
export const BASELINE_TOLERANCE = 0.15;
/** Earlier runs the baseline needs before it replaces the starting bars: a day of runs every 4 hours. */
export const BASELINE_RUNS = 6;

export interface FillRateRecord {
  startedAt: string;
  rates: Record<string, number | null>;
}

/**
 * The lowest fill rate a field may have: its baseline, the mean of the runs
 * in the last BASELINE_DAYS less BASELINE_TOLERANCE, once BASELINE_RUNS runs
 * exist and have a value for it; otherwise its starting bar.
 */
export function fillFloor(
  field: string,
  starting: number | undefined,
  history: FillRateRecord[],
  now = Date.now(),
): { floor: number; from: 'baseline' | 'starting bar' } | null {
  const since = now - BASELINE_DAYS * 86_400_000;
  const past = history.filter((r) => Date.parse(r.startedAt) >= since);
  const values = past.length >= BASELINE_RUNS
    ? past.map((r) => r.rates[field]).filter((v): v is number => typeof v === 'number' && !Number.isNaN(v))
    : [];
  if (values.length > 0) return { floor: values.reduce((a, b) => a + b, 0) / values.length - BASELINE_TOLERANCE, from: 'baseline' };
  return starting === undefined ? null : { floor: starting, from: 'starting bar' };
}

/** For each listing field mapped onto a closed set, Airbnb's value when it is one we haven't accounted for. */
const CLOSED_SETS: Record<string, (l: Listing) => string | null> = {
  roomType: (l) => (l.roomTypeText !== null && l.roomType === null ? l.roomTypeText : null),
  propertyType: (l) => (l.propertyTypeText !== null && l.propertyType === null ? l.propertyTypeText : null),
  bedrooms: (l) => (l.bedrooms !== null && l.bedrooms.count === null ? l.bedrooms.text : null),
  bathrooms: (l) => (l.bathrooms !== null && l.bathrooms.count === null && l.bathrooms.access === null ? l.bathrooms.text : null),
};

/** For each field, a price line item's text when the library could not name what kind of line it is. */
const PRICE_CLOSED_SETS: Record<string, (i: LineItem) => string | null> = {
  discountType: (i) => (i.type === 'discount' && i.discountType === null ? i.rawText : null),
  feeType: (i) => (i.type === 'fee' && i.feeType === null ? i.rawText : null),
  lineItemType: (i) => (i.type === 'other' ? i.rawText : null),
};

/** For each field, a review highlight's text when the library could not name it. */
const REVIEW_CLOSED_SETS: Record<string, (r: Review) => string | null> = {
  stayLength: ({ highlight: h }) => (h?.type === 'length' && h.length === null ? h.rawText : null),
  tripType: ({ highlight: h }) => (h?.type === 'trip' && h.trip === null ? h.rawText : null),
  highlightType: ({ highlight: h }) => (h?.type === 'other' ? h.rawText : null),
};

/**
 * A notice for each closed-set field with values the library maps to null,
 * which a consumer cannot tell from a missing value. The message gives field
 * and count; the values themselves go in detail.
 */
export function closedSetNotices(listings: Listing[], prices: Price[] = [], reviews: Review[] = []): Finding[] {
  return [
    ...unaccounted(CLOSED_SETS, listings, 'listings'),
    ...unaccounted(PRICE_CLOSED_SETS, prices.flatMap((p) => p.items), 'price line items'),
    ...unaccounted(REVIEW_CLOSED_SETS, reviews, 'reviews'),
  ];
}

function unaccounted<T>(sets: Record<string, (x: T) => string | null>, values: T[], noun: string): Finding[] {
  const notices: Finding[] = [];
  for (const [field, unrecognised] of Object.entries(sets)) {
    const counts = new Map<string, number>();
    for (const v of values) {
      const text = unrecognised(v);
      if (text !== null) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    notices.push({
      check: `values.${field}`,
      message: `${total} of ${values.length} ${noun} have a ${field} value we haven't accounted for (${counts.size} distinct)`,
      detail: [...counts].map(([text, n]) => `${JSON.stringify(text)} x${n}`).join(', '),
    });
  }
  return notices;
}
