import { describe, expect, it } from 'vitest';
import type { Review, Reviews } from '../../types.ts';
import { loadFixtures } from '../load-fixtures.ts';
import { checkRepliesSent, checkReviewCounts } from './reviews.ts';

const review: Review = { id: '1', createdAt: '2026-10-30T00:00:00Z', rating: 5, text: 'Great', language: 'en', response: null, highlight: null };
const listing = (total: number | null, returned: number): Reviews => ({ id: '42', total, reviews: Array.from({ length: returned }, () => review) });
const checks = (listings: Reviews[]) => checkReviewCounts(listings).map((f) => f.check);

describe('live check: review counts', () => {
  it('accepts totals at or above the reviews returned, and a listing with none', () => {
    expect(checks([listing(113, 24), listing(3, 3), listing(0, 0)])).toEqual([]);
  });
  it('fails when no listing returns a review', () => {
    expect(checks([listing(0, 0), listing(0, 0)])).toEqual(['reviews.found']);
  });
  it('fails when totals are missing, allowing one in eight', () => {
    const seven = Array.from({ length: 7 }, () => listing(30, 24));
    expect(checks([...seven, listing(null, 24)])).toEqual([]);
    expect(checks([...seven.slice(1), listing(null, 24), listing(null, 24)])).toEqual(['reviews.total']);
  });
  it('fails when a total disagrees with the reviews returned', () => {
    expect(checks([listing(30, 24), listing(5, 24)])).toEqual(['reviews.totalAgrees']);
    expect(checks([listing(30, 24), listing(30, 0)])).toEqual(['reviews.totalAgrees']);
  });
});

describe('live check: host replies', () => {
  const recording = (...reviews: object[]) => ({
    recordedAt: '2026-12-05T00:00:00Z',
    request: { method: 'GET' as const, url: 'https://www.airbnb.com/api/v3/StaysPdpReviewsQuery/x', headers: {}, body: null },
    response: { status: 200, headers: {}, body: JSON.stringify({ data: { reviews: { reviews } } }) },
  });
  const createdAt = '2026-10-30T00:00:00Z';
  it('accepts reviews with and without a reply', () => {
    expect(checkRepliesSent([recording({ createdAt, response: null }, { createdAt, response: 'Thanks!' })])).toEqual([]);
  });
  it('fails when the field is gone or no longer text', () => {
    const [failure] = checkRepliesSent([recording({ createdAt, response: null }, { createdAt }, { createdAt, response: { text: 'Thanks!' } })]);
    expect(failure!.message).toContain('1 of 3 reviews');
    expect(failure!.message).not.toContain('Thanks');
  });
  it('fails when it finds no reviews to judge', () => {
    expect(checkRepliesSent([]).map((f) => f.check)).toEqual(['reviews.replies']);
  });
  it('passes on every recorded fixture', async () => {
    const recordings = (await loadFixtures()).filter((f) => f.product === 'reviews').flatMap((f) => f.recordings);
    expect(checkRepliesSent(recordings)).toEqual([]);
  });
});
