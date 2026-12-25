import { graphql, nodeId } from '../airbnb.ts';
import type { Call } from '../call.ts';
import { ShapeError } from '../parse-errors.ts';
import { asArray, asNumber, asRecord, asString, dig } from '../json.ts';
import type { Highlight, ListingId, Review, Reviews, StayLength, TripType } from '../../types.ts';

export const REVIEWS_PAGE_SIZE = 24;

export function reviewsVariables(id: ListingId, offset: number, limit: number): Record<string, unknown> {
  return {
    // Reviews take a StayListing id, not DemandStayListing.
    id: nodeId('StayListing', id),
    pdpReviewsRequest: {
      fieldSelector: 'for_p3_translation_only',
      forPreview: false,
      limit,
      offset: String(offset),
      showingTranslationButton: false,
      first: limit,
      sortingPreference: 'MOST_RECENT',
      numberOfAdults: '1',
      numberOfChildren: '0',
      numberOfInfants: '0',
      numberOfPets: '0',
      after: null,
    },
  };
}

export function parseReviewsPage(json: unknown): { total: number; reviews: Review[] } {
  const root = dig(json, 'data.presentation.stayProductDetailPage.reviews');
  if (typeof root !== 'object' || root === null) throw new ShapeError('reviews response has no reviews object');
  const list = asRecord(root)['reviews'];
  if (!Array.isArray(list)) throw new ShapeError('reviews response has no reviews list');
  const reviews: Review[] = [];
  for (const raw of asArray(list)) {
    const r = asRecord(raw);
    reviews.push({
      id: requiredString(r, 'id'),
      createdAt: normaliseTimestamp(requiredString(r, 'createdAt')),
      rating: asNumber(r['rating']),
      // Airbnb's translations are in localizedReview; comments is what the guest wrote.
      text: requiredString(r, 'comments'),
      language: requiredString(r, 'language'),
      response: asString(r['response']),
      highlight: parseHighlight(r['highlightType'], r['reviewHighlight']),
    });
  }
  const total = asNumber(dig(root, 'metadata.reviewsCount'));
  if (total === null) throw new ShapeError('reviews response has no reviewsCount');
  return { total, reviews };
}

function requiredString(review: Record<string, unknown>, key: string): string {
  const value = review[key];
  if (typeof value !== 'string') throw new ShapeError(`review has no ${key}`);
  return value;
}

/** Keyed by Airbnb's wording in lower case, which is English because every request asks for it. */
const STAY_LENGTHS = new Map<string, StayLength>([
  ['stayed one night', 'one-night'],
  ['stayed a few nights', 'few-nights'],
  ['stayed about a week', 'about-a-week'],
  ['stayed over a week', 'over-a-week'],
]);

const TRIP_TYPES = new Map<string, TripType>([
  ['stayed with kids', 'kids'],
  ['stayed with a pet', 'pet'],
  ['group trip', 'group'],
]);

/** Null without text: Airbnb sends a highlightType even for a review it shows no label on. */
export function parseHighlight(type: unknown, text: unknown): Highlight | null {
  const rawText = asString(text);
  if (rawText === null) return null;
  const key = rawText.trim().toLowerCase();
  if (type === 'LENGTH_OF_STAY') return { rawText, type: 'length', length: STAY_LENGTHS.get(key) ?? null };
  if (type === 'TYPE_OF_TRIP') return { rawText, type: 'trip', trip: TRIP_TYPES.get(key) ?? null };
  return { rawText, type: 'other' };
}

/** Airbnb sends "2024-05-01T17:03:11Z"; any parseable timestamp is returned in that form. */
function normaliseTimestamp(raw: string): string {
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) throw new ShapeError(`review createdAt is not a timestamp: ${raw}`);
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

export async function fetchReviews(call: Call, id: ListingId, limit: number | 'all'): Promise<Reviews> {
  const want = limit === 'all' ? Infinity : limit;
  const reviews: Review[] = [];
  let total: number;
  do {
    // At least 1, so that a limit of 0 still reads the total.
    const size = Math.min(REVIEWS_PAGE_SIZE, Math.max(1, want - reviews.length));
    const { json, result } = await graphql(call, 'StaysPdpReviewsQuery', reviewsVariables(id, reviews.length, size));
    let page: ReturnType<typeof parseReviewsPage>;
    try {
      page = parseReviewsPage(json);
    } catch (cause) {
      throw call.parseError(cause, result.exchange);
    }
    total = page.total;
    reviews.push(...page.reviews);
    if (page.reviews.length < size) break;
  } while (reviews.length < Math.min(want, total));
  return { id, total, reviews: reviews.slice(0, want) };
}
