# airbnb-dlp

[![CI](https://github.com/NickCrews/airbnb-dlp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NickCrews/airbnb-dlp/actions/workflows/ci.yml?query=branch%3Amain)
[![Live check against airbnb.com, every 4 hours](https://github.com/NickCrews/airbnb-dlp/actions/workflows/test.yml/badge.svg?event=schedule)](https://github.com/NickCrews/airbnb-dlp/actions/workflows/test.yml?query=event%3Aschedule)
![Timestamp of last run of the live check](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.github.com%2Frepos%2FNickCrews%2Fairbnb-dlp%2Factions%2Fworkflows%2Ftest.yml%2Fruns%3Fstatus%3Dcompleted%26per_page%3D1&query=%24.workflow_runs%5B0%5D.run_started_at&logo=github&label=last%20checked&link=https%3A%2F%2Fgithub.com%2FNickCrews%2Fairbnb-dlp%2Factions%2Fworkflows%2Ftest.yml)
[![Repair-loop drill](https://github.com/NickCrews/airbnb-dlp/actions/workflows/drill.yml/badge.svg)](https://github.com/NickCrews/airbnb-dlp/actions/workflows/drill.yml)

Airbnb client in typescript: search results, listing details, availability calendars, price quotes and reviews.

When Airbnb changes its site, a [scheduled live check](https://github.com/NickCrews/airbnb-dlp/actions/workflows/test.yml) catches it and triggers an agent to repair the library. The goal is to publish a new release to npm within a few hours after a breakage. Inspired by [yt-dlp](https://github.com/yt-dlp/yt-dlp), a piece of web infrastructure that somehow just keeps working even when YouTube keeps changing underneath it.

Unofficial; not affiliated with Airbnb, Inc.

## Install

```bash
npm install airbnb-dlp
```

Every repair of an airbnb.com change is released as a new patch version once its package has passed the live check. Only the newest major version gets repairs. To receive them, keep the caret range `npm install` writes, update your lockfile regularly (`npm update airbnb-dlp`), and move to each new major when it comes out. See [docs/release.md](docs/release.md) for how versions are chosen.

Live fetching needs Node 22+, Bun or Deno. See [Runtimes](#runtimes) for browsers and edge runtimes.

## Example

```ts
import { createClient, type SearchHit } from 'airbnb-dlp';

const client = createClient();
const search = client.search([{ area: { place: 'Austin, TX' }, minBedrooms: 2 }]);

async function* ids(hits: AsyncIterable<SearchHit>) {
  for await (const hit of hits) yield hit.listing.id;
}

// Calendars start fetching while the search is still running.
const calendars = client.calendars(ids(search.items()));
for await (const r of calendars.items()) {
  if (!r.ok) console.warn(r.input, r.error.category);
}

const { error, incomplete } = await search.outcome();
```

## What it returns

| Method | Input | Each item |
|---|---|---|
| `search` | queries: an area (bounding box or place) plus filters | a `SearchHit`: the query and a listing card |
| `listings` | listing ids | listing-page attributes: location, room and property type, capacity, beds, bedrooms, bathrooms, registration text, host, co-hosts, photos, amenities |
| `calendars` | listing ids | nightly availability with check-in, check-out and night rules |
| `priceQuotes` | stays | the price of the stay, or per month for long stays, with typed line items (nights, discounts, fees) |
| `reviews` | listing ids | each review's date, rating, text, host reply and stay label, newest first, and Airbnb's total |

Search is complete: each query splits itself by price and by area until no piece hits Airbnb's result cap. Without stay dates, Airbnb prices each listing for a one-week trip, and price filters apply to that price. A `place` is resolved by Airbnb to a map area, so results can include listings near the place but outside its boundary; pass a `bbox` for an exact area.

Search has no room-type filter: Airbnb's own filter ignores some room types, and search cards do not say which a listing is. Filter on `Listing.roomType` from `listings()` instead.

Listing ids are strings, since newer ids are beyond a JavaScript number's precision.

`Listing.host` is the primary host and `Listing.cohosts` everyone else who hosts the listing. A host's id is the same on every listing they host or co-host, and their profile is at `airbnb.com/users/profile/<id>`. The primary host also has an `accountId`, the id in `airbnb.com/users/show/<accountId>`, which Airbnb does not give for co-hosts.

### Prices

Airbnb prices a stay of 28 nights or more by the month, and does not say what the whole stay costs. So a `Price`, from `priceQuotes` or on a search card, is one of two kinds:

```ts
if (price.per === 'stay') console.log(price.total.amount, price.nights);
else console.log(price.perMonth.amount); // the stay's total is not known
```

Search's `price` filter follows the same rule, so it names its unit: `'month'` for a `stay` of 28 nights or more, `'night'` for a shorter one or a search without dates. The wrong unit fails with `RequestRejected` before any request is sent.

```ts
client.search([
  { area, price: { per: 'night', max: 200 } },
  { area, stay: { checkIn: '2027-06-01', checkOut: '2027-07-01' }, price: { per: 'month', max: 4000 } },
]);
```

### Helpers

- `bookableStays(calendar, from)` lists every stay a calendar shows as bookable, applying its check-in, check-out and night rules. Feed it to `priceQuotes`.
- `listingUrl(id)` gives the listing's page on airbnb.com.
- `PROPERTY_TYPES` and `ROOM_TYPES` list every value of `PropertyType` and `RoomType`.
- `AMENITIES` lists every `Amenity` with its `id`, `title` and `description`; see [Amenities](#amenities).

### Amenities

An `Amenity` such as `'kitchen'` means the same thing in a search filter and in a listing's results:

```ts
client.search([{ area, amenities: ['kitchen', 'private_entrance'] }]);

const has = (l: Listing, id: Amenity) => l.amenities?.some((a) => a.id === id && a.available) ?? false;
const homes = listings.filter((l) => has(l, 'kitchen') && has(l, 'private_entrance'));
```

`AMENITIES` is partial on purpose: Airbnb has hundreds of amenities, and the library names only commonly useful ones. `Listing.amenities` still has every amenity on the page; one without a name has a null `id`, so match on its `code` or `title`.

An amenity that is not in a listing's list is unknown rather than absent, since Airbnb marks only some as not included (`available: false`). A few, such as step-free access and king beds, never appear there and can only be searched for: their `listed` in `AMENITIES` is false.

## Bulk calls and errors

Every method is bulk and returns a `Batch`, modelled on fetch's `Response`:

- `items()` streams results as they finish. Inputs can be an async iterable, so one call's items can feed the next.
- `outcome()` resolves with what ended the call early, which inputs are incomplete, and how many requests were made. It never rejects.
- `all()` reads every item into memory, then the outcome.

One listing failing yields a typed error for that item and the rest continue. Each error has a `category`:

| Category | Meaning |
|---|---|
| `NotFound` | the listing is removed or hidden |
| `StayUnavailable` | Airbnb will not quote that stay |
| `Transient` | a server or network error that persisted through retries |
| `BudgetExhausted` | not attempted because `maxRequests` or `maxDurationMs` was reached |
| `Aborted` | the call's `AbortSignal` fired |
| `RequestRejected` | the query is invalid (the message says how), or Airbnb changed something, which upgrading usually fixes |
| `ResponseChanged` | Airbnb changed something; upgrading usually fixes it |
| `Blocked` | Airbnb refused this client, or kept rate-limiting it; ends the whole call |
| `Unknown` | anything else |

Each error carries the last HTTP exchange, bodies included, for debugging.

## Request rate

One client holds one request budget, shared by all its calls. It starts at most 40 requests at once, then 3.3 a second, with at most 8 in flight. That stays below the limits at which Airbnb refuses an IP address: past them, every API request is answered with HTTP 401 for longer than 30 minutes, and the client ends the call as `Blocked` at the first one. A rate limit (HTTP 429) pauses every request for as long as Airbnb's `Retry-After` asks, up to a minute; after three on one request, or a longer `Retry-After`, the call ends as `Blocked`. A challenge page, 403 or 428 ends the call at once. You can lower the ceilings with `createClient({ limits })`, cap a call with `maxRequests` or `maxDurationMs`, or pass an `AbortSignal`, but you cannot raise them. The `trace` option reports every request and every pause. The client does not use proxies, rotate IP addresses or solve challenges.

## Runtimes

Parsing works on Node, Bun, Deno and in browsers. Live fetching works on Node 22+, Bun and Deno (`deno run -A`), through [impit](https://github.com/apify/impit), which sends a current browser's TLS fingerprint (Chrome's by default). Browsers, workers and edge runtimes get a build with no default transport, so `createClient` there needs a `transport`.

Transport, clock and random source are injectable. The `airbnb-dlp/testing` subpath has `recordingTransport`, `replayTransport` and `manualClock` for your own tests.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
