import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseListing } from '../products/listing.ts';
import { fakeTransport, graphqlVariables, ok, testClient } from './helpers.ts';
import type { TransportRequest } from '../../types.ts';

const json = (o: unknown) => ok(JSON.stringify(o));
const userNode = (id: string) => btoa(`ContextualUser:${id}`);
const listingNode = (n: number) => ({
  __typename: 'StaySupplyListing',
  id: btoa(`StaySupplyListing:${n}`),
  nameOrPlaceholderName: `Listing ${n}`,
  demandListing: { listingRatingStats: { overallRatingStats: { ratingAverage: 4.9, ratingCount: '12' } } },
});
const connection = (from: number, n: number, total: number) => ({
  edges: Array.from({ length: n }, (_, i) => ({ node: listingNode(from + i) })),
  pageInfo: { hasNextPage: from + n < total, endCursor: btoa(`idx:${from + n - 1}`), totalCount: total },
});
const permissionDenied = { message: 'Permission denied for id x', path: ['contextualUser', 'reviewHighlightsFromGuests', 0], extensions: { errorType: 'PERMISSION_DENIED', fatal: false } };

/** A host with `total` listings: the profile carries the first 10, later pages start after the cursor's index. */
function hostTransport(total: number) {
  return fakeTransport((req: TransportRequest) => {
    const op = new URL(req.url).pathname.split('/')[3];
    const vars = graphqlVariables(req);
    if (op === 'ContextualPublicProfileQuery') {
      return json({
        errors: [permissionDenied],
        data: {
          contextualUser: {
            __typename: 'ContextualUser',
            id: vars.contextualUserId,
            displayFirstName: 'Brayden',
            about: 'Hi',
            location: 'Anchorage, AK',
            isSuperHost: true,
            identityVerificationTypes: ['Identity', 'Phone number'],
            timeAsHost: { years: 2, months: 6 },
            timeAsUser: { years: 3, months: 11 },
            hostRatingStats: { ratingStats: { ratingAverage: 4.84, ratingCount: '302' } },
            userRepresentationUrl: { profilePictureUrl: 'https://a0.muscache.com/p.jpg' },
            staySupplyListings: connection(0, Math.min(10, total), total),
          },
        },
      });
    }
    const from = Number(atob(vars.after).split(':')[1]) + 1;
    return json({ data: { node: { staySupplyListings: connection(from, Math.min(vars.first, total - from), total) } } });
  });
}

describe('hosts', () => {
  it('reads the profile, despite non-fatal errors on fields an anonymous viewer cannot read', async () => {
    const t = hostTransport(3);
    const { items } = await testClient(t).hosts(['42']).all();
    const r = items[0]!;
    expect(r.ok && r.value).toEqual({
      id: '42',
      name: 'Brayden',
      about: 'Hi',
      location: 'Anchorage, AK',
      superhost: true,
      verifications: ['Identity', 'Phone number'],
      timeAsHost: { years: 2, months: 6 },
      timeOnAirbnb: { years: 3, months: 11 },
      rating: { average: 4.84, count: 302 },
      photoUrl: 'https://a0.muscache.com/p.jpg',
      listings: [0, 1, 2].map((n) => ({ id: String(n), name: `Listing ${n}`, rating: 4.9, reviewCount: 12 })),
    });
    expect(graphqlVariables(t.requests[1]!).contextualUserId).toBe(userNode('42'));
    expect(t.requests).toHaveLength(2);
  });

  it('pages past the profile’s own listings, 100 at a time', async () => {
    const t = hostTransport(252);
    const { items } = await testClient(t).hosts(['42']).all();
    const r = items[0]!;
    expect(r.ok && r.value.listings.map((l) => l.id)).toEqual(Array.from({ length: 252 }, (_, i) => String(i)));
    const pages = t.requests.slice(2).map((q) => graphqlVariables(q).first);
    expect(pages).toEqual([100, 100, 100]);
  });

  it('stops at the limit', async () => {
    const t = hostTransport(252);
    const { items } = await testClient(t).hosts(['42'], { limit: 25 }).all();
    expect(items[0]!.ok && items[0]!.value.listings).toHaveLength(25);
    expect(t.requests.slice(2).map((q) => graphqlVariables(q).first)).toEqual([15]);
  });

  it('reports a user that does not exist as NotFound', async () => {
    const notFound = (field: string) => ({ message: 'Sorry', path: ['contextualUser', field], extensions: { errorType: 'NOT_FOUND', fatal: false } });
    const t = fakeTransport(() =>
      json({
        errors: [notFound('displayFirstName'), notFound('staySupplyListings')],
        data: { contextualUser: { __typename: 'ContextualUser', id: userNode('1'), displayFirstName: null, staySupplyListings: null } },
      }),
    );
    const { items } = await testClient(t).hosts(['1']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('NotFound');
  });

  it('reports a fatal error as RequestRejected', async () => {
    const t = fakeTransport(() => json({ errors: [{ message: 'PersistedQueryNotFound' }] }));
    const { items } = await testClient(t).hosts(['42']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('RequestRejected');
  });

  it('reports a profile without listings as ResponseChanged', async () => {
    const t = fakeTransport(() => json({ data: { contextualUser: { __typename: 'ContextualUser', id: userNode('42'), displayFirstName: 'B' } } }));
    const { items } = await testClient(t).hosts(['42']).all();
    expect(!items[0]!.ok && items[0]!.error.category).toBe('ResponseChanged');
  });
});

describe('Listing.hosts', () => {
  const recorded = JSON.parse(gunzipSync(readFileSync(new URL('../../../fixtures/listings/anchorage-ak.json.gz', import.meta.url))).toString()) as {
    recordings: { request: { url: string }; response: { body: string } }[];
  };
  const body = recorded.recordings.find((r) => r.request.url.includes('/StaysPdpSections/') && r.response.body.includes('"cohosts":[{'))!.response.body;

  it('lists the primary host, then the co-hosts, by ContextualUser id', () => {
    const listing = parseListing('1', JSON.parse(body));
    expect(listing.hosts.map((h) => h.role)).toEqual(['primary', 'cohost']);
    expect(listing.hosts[0]!.name).toBe(listing.host?.name);
    for (const h of listing.hosts) expect(h.id).toMatch(/^\d+$/);
    expect(listing.hosts[0]!.id).not.toBe(listing.hosts[1]!.id);
  });
});
