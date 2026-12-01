/**
 * Host profiles, from the profile page airbnb.com/users/show/<id>: the page's
 * embedded state holds the profile and its first listings. A host with more
 * listings than the page holds is paged with UserProfileBeehiveListingQuery,
 * the query the page's "Show all listings" uses.
 */
import { LOCALE, ORIGIN, graphql, htmlRequest } from '../airbnb.ts';
import type { Call } from '../call.ts';
import { AirbnbError } from '../errors.ts';
import { MarkerMissingError, ShapeError } from '../parse-errors.ts';
import { asArray, asNumber, asRecord, asString, isRecord, isString, objects, type JsonRecord } from '../json.ts';
import type { HostListing, HostProfile, RoomType, UserId } from '../types.ts';
import { duration, ugcText } from './listing.ts';

/** Listings per UserProfileBeehiveListingQuery page. The page itself asks for 12; Airbnb answers up to 100. */
export const HOST_LISTINGS_PAGE_SIZE = 50;

const ROOM_TYPES = new Set<string>(['entire_home', 'private_room', 'shared_room', 'hotel_room']);

export function profileUrl(id: UserId): string {
  return `${ORIGIN}/users/show/${id}?locale=${LOCALE}`;
}

/** Every JSON document embedded in the page's script tags. */
function embeddedJson(html: string): unknown[] {
  const docs: unknown[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      docs.push(JSON.parse(m[1]!));
    } catch {
      // Not every script tag holds JSON the library reads.
    }
  }
  return docs;
}

/** The profile: the object naming this user id that has a list of managed listings. */
function findProfile(docs: unknown[], id: UserId): JsonRecord | null {
  for (const obj of objects(docs)) {
    if (String(obj['userId'] ?? '') !== id) continue;
    if (Object.entries(obj).some(([k, v]) => /^managed_?listings$/i.test(k) && Array.isArray(v))) return obj;
  }
  return null;
}

/** One listing as the profile page or the listings query sends it. */
export function parseHostListing(raw: unknown): HostListing | null {
  const l = asRecord(raw);
  const id = String(l['id'] ?? '');
  if (!/^\d+$/.test(id)) return null;
  const reviewCount = Number(l['reviewCount'] ?? NaN);
  const roomType = asString(l['roomTypeCategory']);
  const rating = asNumber(l['ratingAverage']);
  return {
    id,
    name: asString(l['nameOrPlaceholderName']) ?? asString(l['localizedNameOrPlaceholderName']) ?? asString(l['name']),
    roomType: roomType && ROOM_TYPES.has(roomType) ? (roomType as RoomType) : null,
    rating: rating !== null && rating > 0 ? rating : null,
    reviewCount: Number.isFinite(reviewCount) ? reviewCount : null,
    photoUrl: asString(l['pictureUrl']),
  };
}

function listingsOf(list: unknown[]): HostListing[] {
  return list.flatMap((raw) => {
    const listing = parseHostListing(raw);
    return listing ? [listing] : [];
  });
}

function count(value: unknown): number | null {
  return asNumber(asRecord(value)['count']);
}

/** A profile page as a HostProfile, with the listings it embeds. */
export function parseProfilePage(id: UserId, html: string): HostProfile {
  const profile = findProfile(embeddedJson(html), id);
  if (!profile) {
    // A user that does not exist, or is deactivated, gets the login page, which returns to the profile.
    if (html.includes(`redirect_url=%2Fusers%2Fshow%2F${id}`)) throw new AirbnbError('NotFound', `user ${id} does not exist or is deactivated`);
    if (!html.includes('"api_config"')) throw new MarkerMissingError('profile response is not an airbnb.com page');
    throw new ShapeError('profile page has no profile');
  }
  const managed = Object.entries(profile).find(([k, v]) => /^managed_?listings$/i.test(k) && Array.isArray(v))![1] as unknown[];
  return {
    id,
    name: asString(profile['smartName']) ?? asString(profile['displayFirstName']),
    about: ugcText(profile['about']) ?? ugcText(profile['localizedAbout']),
    location: asString(profile['location']),
    superhost: typeof profile['isSuperhost'] === 'boolean' ? profile['isSuperhost'] : null,
    verifications: asArray(profile['identityVerificationTypes']).filter(isString),
    timeAsHost: duration(profile['timeAsHost']),
    timeOnAirbnb: duration(profile['timeAsUser']),
    reviewsFromGuests: count(profile['reviewsReceivedFromGuests']),
    reviewsFromHosts: count(profile['reviewsReceivedFromHosts']),
    photoUrl: asString(profile['profilePictureUrl']),
    listingCount: asNumber(profile['managedListingsTotalCount']),
    listings: listingsOf(managed),
  };
}

export function hostListingsVariables(id: UserId, offset: number, limit: number): Record<string, unknown> {
  return { userId: id, limit, offset };
}

/** One page of UserProfileBeehiveListingQuery: the list under a key like listings, of listings with an id. */
export function parseHostListingsPage(json: unknown): HostListing[] {
  for (const obj of objects(json)) {
    const list = obj['listings'];
    if (Array.isArray(list) && list.every((l) => isRecord(l) && 'id' in l)) return listingsOf(list);
  }
  throw new ShapeError('host listings response has no listings list');
}

export async function fetchHost(call: Call, id: UserId): Promise<HostProfile> {
  if (!/^\d+$/.test(id)) throw new AirbnbError('NotFound', `user id ${JSON.stringify(id)} is not a decimal id`);
  const page = await call.fetch(htmlRequest(profileUrl(id)));
  const profile = call.parse(page, (html) => {
    try {
      return parseProfilePage(id, html);
    } catch (cause) {
      if (cause instanceof AirbnbError) throw new AirbnbError(cause.category, cause.message, { exchange: page.exchange, cause });
      throw cause;
    }
  });
  const total = profile.listingCount;
  if (total === null || profile.listings.length >= total) return profile;

  const listings: HostListing[] = [];
  const seen = new Set<string>();
  for (let offset = 0; listings.length < total; offset += HOST_LISTINGS_PAGE_SIZE) {
    const { json, result } = await graphql(call, 'UserProfileBeehiveListingQuery', hostListingsVariables(id, offset, HOST_LISTINGS_PAGE_SIZE));
    let pageListings: HostListing[];
    try {
      pageListings = parseHostListingsPage(json);
    } catch (cause) {
      throw call.parseError(cause, result.exchange);
    }
    const fresh = pageListings.filter((l) => !seen.has(l.id));
    for (const l of fresh) seen.add(l.id);
    listings.push(...fresh);
    if (pageListings.length < HOST_LISTINGS_PAGE_SIZE || fresh.length === 0) break;
  }
  return { ...profile, listings };
}
