import type { AirbnbError, ErrorCategory } from './errors.ts';
import type { AMENITIES, PROPERTY_TYPES, ROOM_TYPES } from './reference.ts';

/**
 * A decimal string: newer ids have 19 digits, beyond a JS number's precision.
 * A string rather than a bigint, so results survive JSON.stringify.
 */
export type ListingId = string;
/** A user's account id, as in airbnb.com/users/show/<id>. A decimal string, like ListingId. */
export type UserId = string;
/** 'YYYY-MM-DD', a date at the listing's location. */
export type IsoDate = string;
export interface LatLng {
  lat: number;
  lng: number;
}
/** amount is in major units (dollars). For exact sums, convert to minor units or a decimal type first. */
export interface Money {
  amount: number;
  currency: string;
}

export interface Guests {
  adults?: number;
  children?: number;
  infants?: number;
  pets?: number;
}

// ---------------------------------------------------------------- client

export type Transport = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>;
export interface TransportRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body: string | null;
}
export interface TransportResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface ClientOptions {
  /** Default on Node, Bun and Deno: impit. Required in browsers, workers and edge runtimes, which have no default. */
  transport?: Transport;
  /** Default: the system clock and timers. */
  clock?: Clock;
  /** Returns a number in [0, 1). Default: Math.random. */
  random?: () => number;
  /** ISO 4217 code for every price. Default: 'USD'. */
  currency?: string;
  /**
   * Ceilings: each value can only lower the default. A default client starts
   * at most 40 requests at once, then 3.3 a second, with at most 8 in flight;
   * requestsPerSecond lowers the 3.3, concurrency the 8. The defaults stay
   * below the limits past which Airbnb refuses an IP address's API requests;
   * the refusal then lasts at least 30 minutes.
   */
  limits?: { requestsPerSecond?: number; concurrency?: number };
  /**
   * Receives an event for each call and each request: when it was queued and
   * sent, its status, size and time, and each retry. For logs, metrics and
   * benchmarks. It runs synchronously on the request path, so keep it cheap;
   * an error it throws is ignored.
   */
  trace?: (event: TraceEvent) => void;
}

/**
 * What a client did, as `trace` receives it. `at` is the client clock's time in
 * milliseconds. `call` numbers each bulk call and `request` each request, from
 * 1 per client; a retried request keeps its number with a higher `attempt`.
 */
export type TraceEvent =
  | { type: 'call.start'; at: number; call: number; product: Product }
  | {
      type: 'call.end';
      at: number;
      call: number;
      product: Product;
      /** Items the call yielded, failed results included. */
      items: number;
      requests: number;
      incomplete: number;
      /** What ended the call early, or null. */
      error: ErrorCategory | null;
    }
  | {
      type: 'request';
      at: number;
      call: number;
      request: number;
      attempt: number;
      method: TransportRequest['method'];
      url: string;
      /** Time spent waiting for the client's pace and concurrency limits. */
      queuedMs: number;
    }
  | {
      type: 'response';
      at: number;
      call: number;
      request: number;
      attempt: number;
      status: number;
      bytes: number;
      ms: number;
      /** How the status was classified, or null for a response the product parses. */
      category: ErrorCategory | null;
    }
  | { type: 'request.error'; at: number; call: number; request: number; attempt: number; ms: number; category: ErrorCategory; message: string }
  | { type: 'retry'; at: number; call: number; request: number; attempt: number; delayMs: number; category: ErrorCategory }
  /**
   * The client paused: after a 429, every request is held back for `pauseMs`.
   * `requestsPerSecond` is the client's pace after its first requests.
   */
  | { type: 'pace'; at: number; requestsPerSecond: number; reason: 'rate-limited'; pauseMs: number };

/** The client method a call came from. */
export type Product = 'search' | 'listings' | 'calendars' | 'priceQuotes' | 'reviews' | 'hosts';

export interface Client {
  search(queries: Inputs<SearchQuery>, options?: CallOptions): Batch<SearchQuery, SearchHit>;
  listings(ids: Inputs<ListingId>, options?: CallOptions): Batch<ListingId, Result<ListingId, Listing>>;
  calendars(ids: Inputs<ListingId>, options?: CalendarOptions): Batch<ListingId, Result<ListingId, Calendar>>;
  priceQuotes(stays: Inputs<Stay>, options?: CallOptions): Batch<Stay, Result<Stay, Price>>;
  reviews(ids: Inputs<ListingId>, options?: ReviewsOptions): Batch<ListingId, Result<ListingId, Reviews>>;
  /** Host ids, such as Listing.host.id. A user that does not exist or is deactivated is a NotFound error. */
  hosts(ids: Inputs<UserId>, options?: CallOptions): Batch<UserId, Result<UserId, HostProfile>>;
}

/** Inputs may be a stream, so one call's items can feed the next call. */
export type Inputs<T> = Iterable<T> | AsyncIterable<T>;

/**
 * One bulk call, modelled on fetch's Response. The work starts when the call
 * is made. New requests pause while a small buffer of items is unread.
 */
export interface Batch<I, T> {
  /** Each item once, in completion order. Readable once; a second call throws. Ends normally, also after an early stop. */
  items(): AsyncIterable<T>;
  /** Resolves when the call ends. Never rejects. Called before items() is read, it drains and discards the items. */
  outcome(): Promise<Outcome<I>>;
  /** Reads every item into memory, then the outcome. */
  all(): Promise<{ items: T[]; outcome: Outcome<I> }>;
}

export interface Outcome<I> {
  /** What ended the call early: a BlockedError, an abort, or null. */
  error: AirbnbError | null;
  /**
   * Each input the call read but did not fully cover, and why: not attempted, failed, or a search cut short.
   * Empty when every input read completed. Inputs left unread when the call ended early are not listed.
   */
  incomplete: { input: I; error: AirbnbError }[];
  /** Requests made to Airbnb, retries included. */
  requests: number;
}

/**
 * Every input a non-search call reads yields exactly one Result, including inputs past maxRequests or
 * maxDurationMs, which are read but never attempted ('BudgetExhausted'). A call that ends early (outcome.error
 * is a block or an abort) stops reading its inputs, so inputs after that point yield no Result. Inputs may be
 * a stream that never ends.
 */
export type Result<I, T> = { input: I; ok: true; value: T } | { input: I; ok: false; error: AirbnbError };

export interface CallOptions {
  signal?: AbortSignal;
  /** Start no new requests after this many. */
  maxRequests?: number;
  /** Start no new requests after this long, on the client's clock. */
  maxDurationMs?: number;
}

export interface CalendarOptions extends CallOptions {
  /** Months from the current month. Default: 12. */
  months?: number;
}

export interface ReviewsOptions extends CallOptions {
  /** Newest first. Default: 'all', which pages to the oldest review. */
  limit?: number | 'all';
}

// ---------------------------------------------------------------- search

export interface SearchQuery {
  area: Area;
  stay?: { checkIn: IsoDate; checkOut: IsoDate };
  guests?: Guests;
  /** Per night, in the client's currency. */
  nightlyPrice?: { min?: number; max?: number };
  minBedrooms?: number;
  minBeds?: number;
  minBathrooms?: number;
  propertyGroups?: PropertyGroup[];
  amenities?: Amenity[];
  instantBook?: boolean;
}

/**
 * A bbox with west > east crosses the antimeridian. A place is resolved by Airbnb to a map area,
 * so results can include listings near the place but outside its boundary.
 */
export type Area = { bbox: BBox } | { place: string };
export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** How much of a place the guest books. See ROOM_TYPES. */
export type RoomType = (typeof ROOM_TYPES)[number];
/** What the listing is in: Airbnb's propertyType enum, lowercased. See PROPERTY_TYPES. */
export type PropertyType = (typeof PROPERTY_TYPES)[number];
/** Search filters property types in only four groups. */
export type PropertyGroup = 'house' | 'guesthouse' | 'apartment' | 'hotel';
/** An amenity search can filter on. See AMENITIES. */
export type Amenity = (typeof AMENITIES)[number];

/**
 * One listing found by one query, streamed as found. Each listing appears once
 * per query; a listing matching two queries appears once for each. Whether a
 * query covered its whole area is in Outcome.incomplete.
 */
export interface SearchHit {
  query: SearchQuery;
  listing: SearchListing;
}

export interface SearchListing {
  id: ListingId;
  name: string | null;
  /** Jittered unless the host shows the exact location; see Listing.location.exact. */
  location: LatLng | null;
  rating: number | null;
  reviewCount: number | null;
  badges: string[];
  /**
   * A price quote for this listing. If the search has no date range, Airbnb prices a stay length it
   * chooses, usually 5 nights; price.nights says how many. Null if the price could not be read.
   */
  price: Price | null;
}

// ---------------------------------------------------------------- listing

export interface Listing {
  id: ListingId;
  location: (LatLng & {
    exact: boolean | null;
    /** Whether Airbnb has verified the location. */
    verified: boolean | null;
    /** A description of the area, e.g. "Anchorage, Alaska, United States". */
    subtitle: string | null;
  }) | null;
  /** Set only when the host publishes a street address. */
  address: string | null;
  /** From Airbnb's roomType value; null when Airbnb sends none, or a value we haven't accounted for. */
  roomType: RoomType | null;
  /** Airbnb's roomType value as sent, e.g. "Entire home/apt"; null when Airbnb sends none. */
  roomTypeText: string | null;
  /** From Airbnb's propertyType value; null when Airbnb sends none, or a value we haven't accounted for. */
  propertyType: PropertyType | null;
  /** Airbnb's propertyType value as sent, e.g. "TINY_HOUSE"; null when Airbnb sends none. */
  propertyTypeText: string | null;
  guestCapacity: number | null;
  /** Airbnb's bed count, as it reports it: a bunk bed counts as 2, and 0 can mean the host entered none. */
  beds: number | null;
  /**
   * text is Airbnb's wording: "2 bedrooms" has a count of 2, "Studio" 0.
   * Null when the listing gives no bedroom information; count is null when the wording is not recognised.
   */
  bedrooms: { count: number | null; text: string } | null;
  /**
   * text is Airbnb's wording: "1.5 shared baths" is { count: 1.5, access: 'shared' },
   * "Half-bath" counts 0.5, "No bathroom" is 0, "Shared bathroom" has a null count. A bare "N baths" is private.
   * Null when the listing gives no bathroom information; count and access are null when the wording is not recognised.
   */
  bathrooms: { count: number | null; access: 'private' | 'dedicated' | 'shared' | null; text: string } | null;
  /** The "Registration Details" text as the host entered it, unparsed. Formats vary by city; some read "Exempt". */
  registration: string | null;
  host: Host | null;
  /** The listing's co-hosts, in Airbnb's order. Airbnb gives no account id for them. */
  cohosts: Cohost[];
  /** In the host's order; the first is the cover photo. */
  photoUrls: string[];
}

/** The host card on a listing page. */
export interface Host {
  /** Account id: airbnb.com/users/show/<id>. Input to hosts(). */
  id: UserId;
  /** A first name or a business name. */
  name: string | null;
  about: string | null;
  timeAsHost: { years: number; months: number } | null;
  superhost: boolean | null;
  /** Airbnb's identity-verified badge. */
  verified: boolean | null;
  /** The average over every listing the host has, and how many ratings it averages. */
  rating: { average: number; count: number } | null;
  /** Parsed from "Response rate: 100%" as 1; null when the card has no response rate. */
  responseRate: number | null;
  /** As shown, e.g. "Responds within an hour". */
  responseTime: string | null;
  /** The card's lines as shown, e.g. "My work: Nurse", "Speaks English and Polish". */
  highlights: string[];
  photoUrl: string | null;
}

export interface Cohost {
  /** A first name. */
  name: string | null;
  superhost: boolean | null;
}

// ---------------------------------------------------------------- hosts

/** A user's public profile, from airbnb.com/users/show/<id>. */
export interface HostProfile {
  id: UserId;
  /** A first name or a business name. */
  name: string | null;
  about: string | null;
  /** Where the user lives, as entered, e.g. "Anchorage, AK". */
  location: string | null;
  superhost: boolean | null;
  /** What Airbnb has verified, as shown, e.g. ["Identity", "Email address", "Phone number"]. */
  verifications: string[];
  /** Null for a user who has never hosted. */
  timeAsHost: { years: number; months: number } | null;
  /** Time since the account was created. */
  timeOnAirbnb: { years: number; months: number } | null;
  /** Reviews guests wrote about the user's stays. */
  reviewsFromGuests: number | null;
  /** Reviews hosts wrote about the user as a guest. */
  reviewsFromHosts: number | null;
  photoUrl: string | null;
  /** Airbnb's count of the user's stay listings. */
  listingCount: number | null;
  /** Every stay listing the profile shows, in Airbnb's order. Experiences and services are not included. */
  listings: HostListing[];
}

export interface HostListing {
  id: ListingId;
  name: string | null;
  /** Null when Airbnb sends a room type the library does not know. */
  roomType: RoomType | null;
  rating: number | null;
  reviewCount: number | null;
  /** The cover photo. */
  photoUrl: string | null;
}

// ---------------------------------------------------------------- calendar, quote, reviews

export interface Calendar {
  id: ListingId;
  days: CalendarDay[];
}

export interface CalendarDay {
  date: IsoDate;
  available: boolean;
  checkInAllowed: boolean;
  checkOutAllowed: boolean;
  minNights: number | null;
  maxNights: number | null;
}

export interface Stay {
  id: ListingId;
  checkIn: IsoDate;
  checkOut: IsoDate;
  guests?: Guests;
}

// ---------------------------------------------------------------- price

/** The price of a stay. */
export interface Price {
  /**
   * What the stay costs before taxes: the sum of the items' amounts, so it includes discounts and
   * any fees Airbnb lists separately, such as resort fees.
   */
  total: Money;
  /** From the nights item. */
  nights: number;
  /** In Airbnb's order. Summary lines such as "Price after discount" are left out. */
  items: LineItem[];
}

export type LineItem = {
  /** Airbnb's description of the line, without the amount, e.g. "5 nights x $173.80" or "Resort fee". */
  rawText: string;
  /** Negative for discounts. */
  amount: Money;
} & (
  | {
      /** rawText: "5 nights x $173.80", amount: $869.00 */
      type: 'nights';
      nights: number;
      /** amount / nights, as Airbnb shows it in rawText. */
      perNight: Money;
    }
  | {
      /** rawText: "Last-minute discount", amount: -$6.45 */
      type: 'discount';
      /** Null when Airbnb uses wording the library does not know. */
      discountType: DiscountType | null;
    }
  | {
      /** rawText: "Resort fee", amount: $131.30 */
      type: 'fee';
      /** Null when Airbnb uses wording the library does not know. */
      feeType: FeeType | null;
    }
  | {
      /** A positive line the library does not recognise. */
      type: 'other';
    }
);

/**
 * Airbnb's wording for each: "Last-minute discount", "Long stay discount", "Weekly stay discount",
 * "Early booking discount", "Special offer".
 */
export type DiscountType = 'last-minute' | 'long-stay' | 'weekly' | 'early-booking' | 'special-offer';

/** Airbnb's wording for each: "Resort fee", "Management fee". */
export type FeeType = 'resort' | 'management';

export interface Reviews {
  id: ListingId;
  /** Airbnb's count of all reviews. */
  total: number | null;
  /** Newest first. */
  reviews: Review[];
}

export interface Review {
  /** ISO 8601 UTC timestamp. */
  createdAt: string;
}
