import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseResponseRate, parseListing, ugcText } from '../products/listing.ts';
import { HOST_LISTINGS_PAGE_SIZE, parseHostListing } from '../products/hosts.ts';
import type { Recording } from '../../testing/index.ts';
import { replayTransport } from '../../testing/index.ts';
import type { HostProfile, Result } from '../../types.ts';
import { HOMEPAGE, fakeTransport, graphqlVariables, ok, testClient } from './helpers.ts';

const fixture = (product: string, area: string) =>
  JSON.parse(gunzipSync(readFileSync(new URL(`../../../fixtures/${product}/${area}.json.gz`, import.meta.url))).toString()) as {
    inputs: string[];
    recordings: Recording[];
  };

async function replayHosts(area: string) {
  const f = fixture('hosts', area);
  const transport = replayTransport(f.recordings);
  const { items, outcome } = await testClient(transport).hosts(f.inputs).all();
  const byId = new Map(items.map((r) => [r.input, r] as [string, Result<string, HostProfile>]));
  return { items: byId, outcome };
}

describe('host card on a listing', () => {
  const f = fixture('listings', 'anchorage-ak');
  const body = f.recordings.find((r) => r.request.url.includes('/StaysPdpSections/') && r.response.body.includes('Lexy'))!.response.body;
  const listing = parseListing('1026090354522179366', JSON.parse(body));

  it('reads every field', () => {
    expect(listing.host).toMatchObject({
      id: '517575755',
      name: 'Lexy',
      timeAsHost: { years: 3, months: 5 },
      superhost: true,
      verified: true,
      rating: { average: 4.92, count: 113 },
      responseRate: 1,
      responseTime: 'Responds within an hour',
      highlights: ['My work: RN', "I'm obsessed with: Animals and travel"],
    });
    expect(listing.host!.about).toMatch(/^Lexy\n/);
    expect(listing.host!.photoUrl).toMatch(/^https:\/\/a0\.muscache\.com\//);
  });

  it('reads the co-hosts', () => expect(listing.cohosts).toEqual([{ name: 'Brayden', superhost: true }]));

  it('parses response rates', () => {
    expect(parseResponseRate('Response rate: 100%')).toBe(1);
    expect(parseResponseRate('Response rate: 87%')).toBe(0.87);
    expect(parseResponseRate('Response rate: n/a')).toBeNull();
  });

  it('reads user-written text in any of its shapes', () => {
    expect(ugcText('plain')).toBe('plain');
    expect(ugcText({ source: 'original', localizedString: 'translated' })).toBe('original');
    expect(ugcText({ content: { localizedString: 'nested' } })).toBe('nested');
    expect(ugcText({ text: 'Speaks English' })).toBe('Speaks English');
    expect(ugcText({})).toBeNull();
  });
});

describe('hosts', () => {
  it('reads a profile and the listings its page holds, in one request', async () => {
    const { items, outcome } = await replayHosts('anchorage-ak');
    const r = items.get('369900854')!;
    expect(r.ok && r.value).toMatchObject({
      id: '369900854',
      name: 'Lena',
      location: 'Anchorage, AK',
      superhost: true,
      verifications: ['Identity', 'Email address', 'Phone number'],
      listingCount: 1,
      listings: [{ id: '45689608', roomType: 'entire_home' }],
    });
    expect(outcome.requests).toBe(2);
  });

  it("pages through a host's listings beyond those the profile page holds", async () => {
    const f = fixture('hosts', 'brewster-county-tx');
    const pages = f.recordings.filter((r) => r.request.url.includes('/UserProfileBeehiveListingQuery/'));
    expect(pages.map((r) => graphqlVariables(r.request).offset)).toEqual([0, HOST_LISTINGS_PAGE_SIZE]);
    const { items } = await replayHosts('brewster-county-tx');
    const r = items.get('37970956')!;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.listingCount).toBe(53);
    expect(r.value.listings).toHaveLength(53);
    expect(new Set(r.value.listings.map((l) => l.id)).size).toBe(53);
  });

  it('includes the listing the host was found from', async () => {
    const ids = JSON.parse(readFileSync(new URL('../../../fixtures/listing-ids.json', import.meta.url), 'utf8')) as Record<string, string[]>;
    for (const area of ['austin-tx', 'brewster-county-tx', 'hilo-hi', 'anchorage-ak']) {
      const { items } = await replayHosts(area);
      const listed = new Set([...items.values()].flatMap((r) => (r.ok ? r.value.listings.map((l) => l.id) : [])));
      for (const id of ids[area]!) expect(listed, `${area} ${id}`).toContain(id);
    }
  });

  it('reports a user that does not exist as NotFound', async () => {
    const { items } = await replayHosts('missing');
    const r = [...items.values()][0]!;
    expect(!r.ok && r.error.category).toBe('NotFound');
  });

  it('refuses an id that is not decimal without a request', async () => {
    const t = fakeTransport(() => ok(''));
    const { items, outcome } = await testClient(t).hosts(['../rooms/1']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('NotFound');
    expect(outcome.requests).toBe(0);
  });

  it('reports an airbnb.com page without a profile as ResponseChanged', async () => {
    const t = fakeTransport(() => ok(HOMEPAGE));
    const { items } = await testClient(t).hosts(['42']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('ResponseChanged');
  });

  it('treats a page that is not airbnb.com as Blocked', async () => {
    const t = fakeTransport(() => ok('<html>bot check</html>'));
    const outcome = await testClient(t).hosts(['42']).outcome();
    expect(outcome.error?.category).toBe('Blocked');
  });

  it('maps listings, leaving unknown room types and unrated listings null', () => {
    expect(parseHostListing({ id: '7', nameOrPlaceholderName: 'Cabin', roomTypeCategory: 'treehouse', ratingAverage: 0, reviewCount: '0', pictureUrl: 'https://x' })).toEqual({
      id: '7',
      name: 'Cabin',
      roomType: null,
      rating: null,
      reviewCount: 0,
      photoUrl: 'https://x',
    });
    expect(parseHostListing({ id: 'U3RheQ==' })).toBeNull();
  });
});
