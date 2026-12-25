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

export function parseReviewsPage(json: unknown): { total: number | null; reviews: Review[] } {
  const root = dig(json, 'data.presentation.stayProductDetailPage.reviews');
  if (typeof root !== 'object' || root === null) throw new ShapeError('reviews response has no reviews object');
  const list = asRecord(root)['reviews'];
  if (!Array.isArray(list)) throw new ShapeError('reviews response has no reviews list');
  const reviews: Review[] = [];
  for (const raw of asArray(list)) {
    const r = asRecord(raw);
    const id = asString(r['id']);
    if (id === null) throw new ShapeError('review has no id');
    const createdAt = r['createdAt'];
    if (typeof createdAt !== 'string') throw new ShapeError('review has no createdAt');
    reviews.push({
      id,
      createdAt: normaliseTimestamp(createdAt),
      rating: asNumber(r['rating']),
      // Airbnb's translations are in localizedReview; comments is what the guest wrote.
      text: asString(r['comments']),
      language: asString(r['language']),
      response: asString(r['response']),
      highlight: parseHighlight(r['highlightType'], r['reviewHighlight']),
    });
  }
  return { total: asNumber(dig(root, 'metadata.reviewsCount')), reviews };
}

/** Keyed by Airbnb's wording in lower case, which is English because every request asks for it. */
const STAY_LENGTHS: Record<string, StayLength> = {
  'stayed one night': 'one-night',
  'stayed a few nights': 'few-nights',
  'stayed about a week': 'about-a-week',
  'stayed over a week': 'over-a-week',
};

const TRIP_TYPES: Record<string, TripType> = {
  'stayed with kids': 'kids',
  'stayed with a pet': 'pet',
  'group trip': 'group',
};

/** Null without text: Airbnb sends a highlightType even for a review it shows no label on. */
export function parseHighlight(type: unknown, text: unknown): Highlight | null {
  const rawText = asString(text);
  if (rawText === null) return null;
  const key = rawText.trim().toLowerCase();
  if (type === 'LENGTH_OF_STAY') return { rawText, type: 'length', length: STAY_LENGTHS[key] ?? null };
  if (type === 'TYPE_OF_TRIP') return { rawText, type: 'trip', trip: TRIP_TYPES[key] ?? null };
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
  let total: number | null = null;
  while (reviews.length < want) {
    const size = Math.min(REVIEWS_PAGE_SIZE, want - reviews.length);
    const { json, result } = await graphql(call, 'StaysPdpReviewsQuery', reviewsVariables(id, reviews.length, size));
    let page: ReturnType<typeof parseReviewsPage>;
    try {
      page = parseReviewsPage(json);
    } catch (cause) {
      throw call.parseError(cause, result.exchange);
    }
    total = page.total ?? total;
    reviews.push(...page.reviews);
    if (page.reviews.length < size) break;
    if (total !== null && reviews.length >= total) break;
  }
  return { id, total, reviews };
}
