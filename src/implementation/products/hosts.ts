/**
 * Host profiles, by the ContextualUser id a listing gives each of its hosts
 * and co-hosts. ContextualPublicProfileQuery, the query behind
 * airbnb.com/users/profile/<id>, returns the profile and the first listings;
 * UserProfileContextualListingsQuery pages through the rest.
 *
 * Both answer with non-fatal errors for fields an anonymous viewer may not
 * read, such as the reviewers on the profile's reviews, so those are ignored.
 */
import { decodeNodeId, graphql, nodeId } from '../airbnb.ts';
import type { Call } from '../call.ts';
import { AirbnbError } from '../../errors.ts';
import { ShapeError } from '../parse-errors.ts';
import { asArray, asBoolean, asNumber, asRecord, asString, dig, isRecord, isString } from '../json.ts';
import type { HostId, HostListing, HostProfile } from '../../types.ts';

/** Listings per page after the profile's own: Airbnb answers up to 100. */
export const HOST_LISTINGS_PAGE_SIZE = 100;

export function profileVariables(id: HostId): Record<string, unknown> {
  return { contextualUserId: nodeId('ContextualUser', id), viewerUserId: '', isViewerLoggedIn: false, isLoggedInUserViewingOtherProfile: false };
}

export function listingsVariables(id: HostId, first: number, after: string): Record<string, unknown> {
  return { contextualUserId: nodeId('ContextualUser', id), first, after };
}

interface ListingsPage {
  listings: HostListing[];
  /** The cursor of the next page, or null on the last. */
  next: string | null;
}

/** A count Airbnb may send as a number or as a numeric string, like "302". */
function count(value: unknown): number | null {
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return asNumber(value);
}

function duration(value: unknown): { years: number; months: number } | null {
  const time = asRecord(value);
  const years = asNumber(time['years']);
  const months = asNumber(time['months']);
  return years !== null && months !== null ? { years, months } : null;
}

/** A user-written text: a plain string, or a UGCText object. */
function text(value: unknown): string | null {
  if (typeof value === 'string') return asString(value);
  const t = asRecord(value);
  return asString(t['localizedStringWithTranslationPreference']) ?? asString(t['localizedString']) ?? asString(t['source']);
}

function hostListing(node: unknown): HostListing | null {
  const n = asRecord(node);
  const id = decodeNodeId(n['id'], 'StaySupplyListing');
  if (!id) return null;
  const demand = asRecord(n['demandListing']);
  const stats = asRecord(dig(demand, 'listingRatingStats.overallRatingStats'));
  return {
    id,
    name: asString(n['nameOrPlaceholderName']) ?? text(dig(demand, 'description.name')),
    rating: asNumber(stats['ratingAverage']),
    reviewCount: count(stats['ratingCount']),
  };
}

/** A staySupplyListings connection: its listings and the next page's cursor. */
export function parseListingsConnection(connection: unknown): ListingsPage {
  if (!isRecord(connection) || !Array.isArray(connection['edges'])) throw new ShapeError('host has no staySupplyListings edges');
  const listings = connection['edges'].flatMap((e) => {
    const listing = hostListing(asRecord(e)['node']);
    return listing ? [listing] : [];
  });
  const pageInfo = asRecord(connection['pageInfo']);
  const cursor = asString(pageInfo['endCursor']);
  return { listings, next: pageInfo['hasNextPage'] === true && cursor ? cursor : null };
}

const hasNotFound = (json: unknown) =>
  asArray(asRecord(json)['errors']).some((e) => asRecord(asRecord(e)['extensions'])['errorType'] === 'NOT_FOUND');

/** A profile from a ContextualPublicProfileQuery response, with its first page of listings. */
export function parseProfile(id: HostId, json: unknown): { profile: HostProfile; next: string | null } {
  const user = dig(json, 'data.contextualUser');
  // A user that does not exist comes back with every field but its id null, each refused as NOT_FOUND.
  const empty = !isRecord(user) || Object.entries(user).every(([k, v]) => k === '__typename' || k === 'id' || v === null);
  if (empty && hasNotFound(json)) throw new AirbnbError('NotFound', `host ${id} does not exist`);
  if (!isRecord(user) || empty) throw new ShapeError('profile response has no contextualUser');
  const page = parseListingsConnection(user['staySupplyListings']);
  const stats = asRecord(dig(user, 'hostRatingStats.ratingStats'));
  const average = asNumber(stats['ratingAverage']);
  const ratings = count(stats['ratingCount']);
  return {
    profile: {
      id,
      name: asString(user['displayFirstName']),
      about: text(user['about']),
      location: asString(user['location']),
      superhost: asBoolean(user['isSuperHost']),
      verifications: asArray(user['identityVerificationTypes']).filter(isString),
      timeAsHost: duration(user['timeAsHost']),
      timeOnAirbnb: duration(user['timeAsUser']),
      rating: average !== null && ratings !== null && ratings > 0 ? { average, count: ratings } : null,
      photoUrl: asString(dig(user, 'userRepresentationUrl.profilePictureUrl')),
      listings: page.listings,
    },
    next: page.next,
  };
}

export async function fetchHost(call: Call, id: HostId, limit: number | 'all'): Promise<HostProfile> {
  const want = limit === 'all' ? Infinity : limit;
  const profileResponse = await graphql(call, 'ContextualPublicProfileQuery', profileVariables(id), 'GET', { partial: true });
  let parsed: ReturnType<typeof parseProfile>;
  try {
    parsed = parseProfile(id, profileResponse.json);
  } catch (cause) {
    throw call.parseError(cause, profileResponse.result.exchange);
  }
  const { profile } = parsed;
  const seen = new Set(profile.listings.map((l) => l.id));
  let next = parsed.next;
  while (next && profile.listings.length < want) {
    const first = Math.min(HOST_LISTINGS_PAGE_SIZE, want - profile.listings.length);
    const { json, result } = await graphql(call, 'UserProfileContextualListingsQuery', listingsVariables(id, first, next), 'GET', { partial: true });
    let page: ListingsPage;
    try {
      page = parseListingsConnection(dig(json, 'data.node.staySupplyListings'));
    } catch (cause) {
      throw call.parseError(cause, result.exchange);
    }
    const added = page.listings.filter((l) => !seen.has(l.id));
    for (const l of added) seen.add(l.id);
    profile.listings.push(...added);
    // A page that adds nothing would repeat forever.
    next = added.length > 0 ? page.next : null;
  }
  profile.listings.splice(want);
  return profile;
}
