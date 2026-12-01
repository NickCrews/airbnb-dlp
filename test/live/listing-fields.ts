/**
 * How the live check judges the fields of sampled listings: fill rates and
 * their rolling baseline, registrations, and values outside a closed set.
 * Pure functions, unit-tested in test/live-check.test.ts.
 */
import type { Notice } from '../../scripts/live-check/results.ts';
import type { Listing } from '../../src/types.ts';

/** Below this many listings a share says too little to judge, so it is left out. */
export const MIN_SAMPLE = 5;

/** Share of listings that pass a test, or NaN for fewer than MIN_SAMPLE listings. */
export function sampleShare(listings: Listing[], has: (l: Listing) => boolean): number {
  return listings.length < MIN_SAMPLE ? NaN : listings.filter(has).length / listings.length;
}

/** Campsites, tents and RVs have no bedroom line on Airbnb. */
export const OUTDOOR_TYPES = new Set(['CAMPSITE', 'TENT', 'RV']);

/** A hotel room has no short-term-rental registration. */
export const isHotelRoom = (l: Listing) => l.roomType === 'hotel_room' || l.propertyType === 'HOTEL';

/** Whether each field the fill rates track has a value. */
export const FILLED: Record<string, (l: Listing) => boolean> = {
  location: (l) => l.location !== null,
  roomType: (l) => l.roomType !== null,
  guestCapacity: (l) => l.guestCapacity !== null,
  host: (l) => l.host !== null,
  photoUrls: (l) => l.photoUrls.length > 0,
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
  const entireHomes = listings.filter((l) => l.roomType === 'entire_home' && !OUTDOOR_TYPES.has(l.propertyType ?? ''));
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

/** For each field mapped onto a closed set, Airbnb's text when the mapping left it unrecognised. */
const CLOSED_SETS: Record<string, (l: Listing) => string | null> = {
  roomType: (l) => (l.roomTypeText !== null && l.roomType === null ? l.roomTypeText : null),
  bedrooms: (l) => (l.bedrooms !== null && l.bedrooms.count === null ? l.bedrooms.text : null),
  bathrooms: (l) => (l.bathrooms !== null && l.bathrooms.count === null && l.bathrooms.access === null ? l.bathrooms.text : null),
};

/**
 * A notice for each closed-set field with values the library maps to null,
 * which a consumer cannot tell from a missing value.
 */
export function closedSetNotices(listings: Listing[]): Notice[] {
  const notices: Notice[] = [];
  for (const [field, unrecognised] of Object.entries(CLOSED_SETS)) {
    const counts = new Map<string, number>();
    for (const l of listings) {
      const text = unrecognised(l);
      if (text !== null) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    notices.push({
      check: `values.${field}`,
      message: `${total} of ${listings.length} listings have a ${field} value the library does not recognise (${counts.size} distinct)`,
      detail: [...counts].map(([text, n]) => `${JSON.stringify(text)} x${n}`).join(', '),
    });
  }
  return notices;
}
