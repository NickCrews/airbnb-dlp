/**
 * The data-quality and performance contract: the reference areas, the live
 * check's thresholds and the benchmark's bar. docs/contract.md describes the
 * promises these numbers set.
 */
import type { BBox } from '../src/types.ts';

export interface Area {
  id: string;
  kind: 'dense' | 'rural' | 'hawaii' | 'alaska';
  bbox: BBox;
  minListings: number;
  registrationLaw: boolean;
}

export const AREAS: Area[] = [
  { id: 'austin-tx', kind: 'dense', bbox: { south: 30.2, west: -97.8, north: 30.33, east: -97.68 }, minListings: 100, registrationLaw: true },
  { id: 'brewster-county-tx', kind: 'rural', bbox: { south: 29.0, west: -103.8, north: 30.7, east: -102.4 }, minListings: 50, registrationLaw: false },
  { id: 'hilo-hi', kind: 'hawaii', bbox: { south: 19.6, west: -155.2, north: 19.8, east: -154.95 }, minListings: 100, registrationLaw: true },
  { id: 'anchorage-ak', kind: 'alaska', bbox: { south: 61.05, west: -150.05, north: 61.25, east: -149.65 }, minListings: 100, registrationLaw: true },
];

export interface Thresholds {
  requestBudget: number;
  sampleListingsPerArea: number;
  fetchSuccessShare: { listings: number; calendars: number; priceQuotes: number; reviews: number };
  baselineDays: number;
  baselineTolerance: number;
  starting: {
    listingFields: Record<string, number>;
    bedroomsOfEntireHomes: number;
    exactLocationShare: { min: number; max: number };
    searchCardsWithPrice: number;
  };
  /** An area where nearly every listing shows a registration, and the share of its sampled listings below which the check fails. */
  registration: { area: string; minShare: number };
  ranges: { nightlyPriceUsd: { min: number; max: number }; calendarMonths: number };
  coverage: { auditBoxes: number; maxMissShare: number };
  /** Sampled listings allowed per field whose Airbnb value the library maps to null. */
  maxUnrecognisedValues: number;
  /** The sustained-load stage (`--sustained`): its area, listings, minimum pace and own request budget. */
  sustained: { area: string; ids: number; minRequestsPerSecond: number; requestBudget: number };
}

export const THRESHOLDS: Thresholds = {
  requestBudget: 150,
  sampleListingsPerArea: 8,
  fetchSuccessShare: { listings: 0.875, calendars: 0.875, priceQuotes: 0.75, reviews: 0.875 },
  baselineDays: 14,
  baselineTolerance: 0.15,
  starting: {
    listingFields: {
      location: 0.9,
      roomType: 0.9,
      guestCapacity: 0.9,
      host: 0.9,
      photoUrls: 0.9,
      beds: 0.75,
      bathrooms: 0.9,
      locationSubtitle: 0.9,
      locationVerified: 0.9,
    },
    bedroomsOfEntireHomes: 0.9,
    exactLocationShare: { min: 0.1, max: 0.9 },
    searchCardsWithPrice: 0.9,
  },
  registration: { area: 'anchorage-ak', minShare: 0.5 },
  ranges: { nightlyPriceUsd: { min: 10, max: 20000 }, calendarMonths: 12 },
  coverage: { auditBoxes: 3, maxMissShare: 0.05 },
  maxUnrecognisedValues: 0,
  sustained: { area: 'anchorage-ak', ids: 500, minRequestsPerSecond: 3, requestBudget: 1200 },
};

/**
 * The benchmark runs the live check (scripts/live-check/check.ts) on each
 * implementation it compares and measures it from the client's trace. An
 * implementation completes when its live check passes. The bar: complete on
 * every runner, no more refusals than the base, and at least minSpeedRatio of
 * the base's speed. Measured settings, not guesses about Airbnb's limit.
 */
export interface BenchmarkContract {
  /** Run the live check's pull-request set rather than the full one. */
  small: boolean;
  runners: number;
  minSpeedRatio: number;
}

export const BENCHMARK: BenchmarkContract = { small: true, runners: 5, minSpeedRatio: 0.9 };
