import { describe, expect, it } from 'vitest';
import { checkAmenities, isSearchResponse, PANEL_IDS, panelAmenities } from './amenities.ts';
import type { Recording } from '../../testing/index.ts';
import { loadFixtures } from '../load-fixtures.ts';

const searches = (await loadFixtures()).filter((f) => f.product === 'search');

describe("search's amenity ids", () => {
  it.each(searches.map((f) => [f.area, f] as const))("match the filter panel in every recorded search response in %s", (_area, fixture) => {
    const responses = fixture.recordings.filter(isSearchResponse);
    expect(responses.length).toBeGreaterThan(0);
    for (const r of responses) {
      const panel = panelAmenities(r.response.body);
      expect(panel).not.toBeNull();
      expect([...panel!.keys()].sort((a, b) => a - b)).toEqual(Object.values(PANEL_IDS).sort((a, b) => a - b));
    }
  });
});

/** A search response whose filter panel offers these amenity ids. */
function search(panel: Record<number, string>): Recording {
  const items = Object.entries(panel).map(([id, title]) => ({
    __typename: 'ExploreIconPillFilterItem',
    text: { __typename: 'TitleText', title },
    searchParams: { params: [{ key: 'amenities', inArray: true, value: { __typename: 'LongValue', longValue: id }, valueType: 'array' }] },
  }));
  return {
    recordedAt: '2026-12-05T00:00:00.000Z',
    request: { method: 'POST', url: 'https://www.airbnb.com/api/v3/StaysSearch/abc', headers: {}, body: '{}' },
    response: { status: 200, headers: {}, body: JSON.stringify({ data: { filterPanel: { sections: [{ items }] } } }) },
  };
}

describe('the live check on amenities', () => {
  const ids = { wifi: 4, hot_tub: 25 };

  it('passes when the panel offers exactly the ids search sends', () => {
    expect(checkAmenities([search({ 4: 'Wifi', 25: 'Hot tub' })], ids)).toEqual({ failures: [], notices: [] });
  });

  it('takes the panel from every search response together', () => {
    expect(checkAmenities([search({ 4: 'Wifi' }), search({ 25: 'Hot tub' })], ids)).toEqual({ failures: [], notices: [] });
  });

  it('fails when the panel no longer offers an id search sends', () => {
    const { failures, notices } = checkAmenities([search({ 4: 'Wifi' })], ids);
    expect(failures.map((f) => f.check)).toEqual(['amenities.gone']);
    expect(failures[0]!.message).toContain('hot_tub (25)');
    expect(notices).toEqual([]);
  });

  it('files a notice when the panel offers an id search does not, with its label in detail', () => {
    const { failures, notices } = checkAmenities([search({ 4: 'Wifi', 25: 'Hot tub', 61: 'Beach access' })], ids);
    expect(failures).toEqual([]);
    expect(notices.map((n) => n.check)).toEqual(['amenities.new']);
    expect(notices[0]!.message).not.toContain('Beach access');
    expect(notices[0]!.detail).toBe('61 "Beach access"');
  });

  it('passes when the panel shows an amenity the table has but does not mark as in the panel', () => {
    expect(checkAmenities([search({ 4: 'Wifi', 25: 'Hot tub', 92: 'Dishwasher' })], ids)).toEqual({ failures: [], notices: [] });
  });

  it('files a notice when no search response has a panel', () => {
    const bare = search({});
    expect(checkAmenities([bare], ids).notices.map((n) => n.check)).toEqual(['amenities.panel']);
  });

  it('checks nothing without a successful search response', () => {
    const refused = search({ 4: 'Wifi' });
    refused.response = { ...refused.response, status: 403 };
    expect(checkAmenities([refused], ids)).toEqual({ failures: [], notices: [] });
  });
});
