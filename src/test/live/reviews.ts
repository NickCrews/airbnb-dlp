/**
 * Checks on review data whose loss parses without an error: a listing's
 * reviews, which would look like a listing with none, and the hosts' replies,
 * which would look like reviews without one.
 */
import type { Recording } from '../../testing/index.ts';
import type { Reviews } from '../../types.ts';
import type { Finding } from './finding.ts';
import { type Json, isRecord, list, objects } from './json.ts';

/** Whether the listings have reviews, as many as their totals allow. Expects at least one listing. */
export function checkReviewCounts(listings: Reviews[]): Finding[] {
  const failures: Finding[] = [];
  const fail = (check: string, message: string) => failures.push({ check, message });

  if (listings.every((l) => l.reviews.length === 0)) fail('reviews.found', `none of ${listings.length} listings returned a review`);

  const disagree = listings.filter((l) => l.total < l.reviews.length || (l.total > 0 && l.reviews.length === 0));
  if (disagree.length > 0) {
    fail('reviews.totalAgrees', `${disagree.length} of ${listings.length} listings have fewer reviews in their total than were returned, or a total but no reviews`);
  }
  return failures;
}

/** Every review in the recorded responses, as Airbnb sent it. */
function rawReviews(recordings: Recording[]): Json[] {
  return recordings.flatMap((r) => {
    let body: unknown;
    try {
      body = JSON.parse(r.response.body);
    } catch {
      return [];
    }
    return [...objects(body)].flatMap((o) => list(o['reviews'])).filter(isRecord).filter((review) => 'createdAt' in review);
  });
}

/**
 * Whether Airbnb still sends each review's `response`, the host's reply. Most
 * reviews have none, so a share of parsed replies says little; Airbnb sends
 * the key as null for those, and only its absence means the field is gone.
 */
export function checkRepliesSent(recordings: Recording[]): Finding[] {
  const reviews = rawReviews(recordings);
  const readable = reviews.filter((r) => r['response'] === null || typeof r['response'] === 'string').length;
  if (reviews.length > 0 && readable === reviews.length) return [];
  return [{ check: 'reviews.replies', message: `${readable} of ${reviews.length} reviews in Airbnb's responses have a response field that is text or null` }];
}
