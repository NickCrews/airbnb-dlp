/**
 * The live check as a function: runs every product against airbnb.com through
 * the given library and decides whether it still works. The command line
 * (run.ts) runs it on this checkout's library; the benchmark runs it on each
 * implementation it compares, so both judge "works" by the same checks.
 */
import type { AirbnbError, ErrorCategory } from '../../src/errors.ts';
import { header, isChallenge } from '../../src/classify.ts';
import { recordingTransport, type Recording } from '../../src/testing/index.ts';
import type { BBox, Calendar, Client, ClientOptions, HostProfile, Listing, Outcome, Result, SearchHit, SearchQuery, Stay, TraceEvent, Transport } from '../../src/types.ts';
import { inBox } from '../../src/products/search.ts';
import { safeToday, addDays } from '../../src/dates.ts';
import { type Area, type Failure, type Report, loadContract, sampleEvenly } from './contract.ts';
import { checkFillRates, fillRates } from './fill-rates.ts';
import { checkRegistration } from './registration.ts';
import { checkClosedSets } from './closed-sets.ts';

/** The parts of a library build the live check runs: its client, a helper, and its default transport. */
export interface Library {
  createClient(options?: ClientOptions): Client;
  bookableStays(calendar: Calendar, from: string): Iterable<Stay>;
  impitTransport(): Transport;
}

export interface LiveCheckOptions {
  lib: Library;
  /** The pull-request set: one area, fewer samples. */
  small: boolean;
  /** Also run the sustained-load stage (thresholds.sustained) at the end. */
  sustained?: boolean;
  /** Reports from earlier runs, for fill-rate baselines. */
  history: Report[];
  /** Receives the client's trace events, for the benchmark. */
  trace?: (event: TraceEvent) => void;
  /** Receives each log line as it is written. Default: console.log. */
  print?: (line: string) => void;
}

export interface LiveCheckResult {
  report: Report;
  recordings: Recording[];
  log: string[];
}

export async function liveCheck({ lib, small, sustained = false, history, trace, print = console.log }: LiveCheckOptions): Promise<LiveCheckResult> {
  const { bookableStays, createClient, impitTransport } = lib;
  const { areas: allAreas, thresholds } = loadContract();
  /** Everything the run prints, also written to log.txt so the issue it files can quote it. */
  const logLines: string[] = [];
  function log(line = ''): void {
    print(line);
    logLines.push(line);
  }
  const areas = small ? allAreas.filter((a) => a.kind === 'rural').slice(0, 1) : allAreas;
  const perArea = small ? 4 : thresholds.sampleListingsPerArea;

  /**
   * Error text can quote Airbnb's responses, so the log keeps it to one short
   * line; the full text is in report.json and the recordings.
   */
  function oneLine(text: string, max = 300): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
  }

  /**
   * Logs every exchange: operation, status, size and time, so a failed run
   * shows where it went wrong. With `failuresOnly`, only exchanges other than a 200.
   */
  let exchanges = 0;
  /** Whether the run's first API response was Airbnb's safety net: the IP address was refused before the library sent anything. */
  let firstApiResponse: 'safety net' | 'other' | null = null;
  function loggingTransport(inner: Transport, failuresOnly = false): Transport {
    return async (request, signal) => {
      const n = ++exchanges;
      const started = Date.now();
      const what = `${request.method} ${new URL(request.url).pathname}`;
      try {
        const response = await inner(request, signal);
        if (firstApiResponse === null && new URL(request.url).pathname.startsWith('/api/')) {
          firstApiResponse = response.status === 401 && header(response.headers, 'x-airbnb-safety-net') === 'True' ? 'safety net' : 'other';
        }
        const note = isChallenge(response) ? ' (challenge page)' : '';
        if (!failuresOnly || response.status !== 200) log(`    #${n} ${what} -> ${response.status}${note}, ${response.body.length} bytes, ${Date.now() - started} ms`);
        return response;
      } catch (error) {
        log(`    #${n} ${what} -> threw after ${Date.now() - started} ms: ${oneLine(String(error))}`);
        throw error;
      }
    };
  }

  const transport = recordingTransport(loggingTransport(impitTransport()));
  // The library's default pace, as callers get it: a pace Airbnb refuses fails the live check.
  const client: Client = createClient(trace ? { transport, trace } : { transport });
  const startedAt = new Date().toISOString();
  const today = safeToday(Date.now());
  const failures: Failure[] = [];
  const notices: Failure[] = [];
  /** Requests the run may make, and has made: the checks share one budget, the sustained stage has its own. */
  interface Budget {
    limit: number;
    used: number;
  }
  const checksBudget: Budget = { limit: thresholds.requestBudget, used: 0 };
  const sustainedBudget: Budget = { limit: thresholds.sustained.requestBudget, used: 0 };
  let blocked: AirbnbError | null = null;

  function fail(category: ErrorCategory, check: string, message: string, detail?: string): void {
    failures.push(detail === undefined ? { category, check, message } : { category, check, message, detail });
    log(`  FAIL [${category}] ${check}: ${message}`);
    if (detail !== undefined) log(`    detail: ${oneLine(detail)}`);
  }

  /**
   * Requests each stage may make. Together they stay within the run budget of
   * 165, with the fully searched area taking the largest share. The API key
   * request is counted in the first stage.
   */
  const ALLOWANCE = {
    fullSearch: 43,
    areaSearch: 9,
    coverage: 1,
    filterSearch: 3,
    filterPages: 2,
    listings: 8,
    calendars: 8,
    priceQuotes: 8,
    reviews: 8,
    // One profile page per host, and a page of listings per 50 beyond the 10 the profile page holds.
    hosts: 12,
  };

  /** Runs one call within its allowance and the remaining budget; a block stops the whole run. */
  async function run<I, T>(
    name: string,
    allowance: number,
    start: (maxRequests: number) => { all(): Promise<{ items: T[]; outcome: Outcome<I> }> },
    budget: Budget = checksBudget,
  ): Promise<{ items: T[]; outcome: Outcome<I> } | null> {
    if (blocked) {
      log(`${name}: skipped, the run is blocked`);
      return null;
    }
    const most = Math.min(allowance, budget.limit - budget.used);
    if (most <= 0) {
      fail('Unknown', name, 'the run budget is spent; the live check needs fewer requests');
      return null;
    }
    log(`${name}: up to ${most} requests (${budget.used} of ${budget.limit} used so far)`);
    const result = await start(most).all();
    budget.used += result.outcome.requests;
    const { error, incomplete } = result.outcome;
    const ended = error ? `; ended early: ${error.category}: ${oneLine(error.message)}` : '';
    const partial = incomplete.length > 0 ? `; ${incomplete.length} incomplete (${[...new Set(incomplete.map((i) => i.error.category))].join(', ')})` : '';
    log(`${name}: ${result.items.length} items from ${result.outcome.requests} requests${ended}${partial}`);
    if (result.outcome.error?.category === 'Blocked') {
      blocked = result.outcome.error;
      if (firstApiResponse === 'safety net') {
        fail('Blocked', 'runner.refused', "Airbnb's safety net refused this runner's IP address at the run's first API request, before the library could have caused it", result.outcome.error.message);
      } else {
        fail('Blocked', name, 'Airbnb blocked the run', result.outcome.error.message);
      }
    } else if (result.outcome.error) {
      fail(result.outcome.error.category, name, 'the call ended early', result.outcome.error.message);
    }
    return result;
  }

  function successShare<I, T>(name: string, items: Result<I, T>[], min: number): void {
    if (items.length === 0) return;
    const okCount = items.filter((r) => r.ok).length;
    if (okCount / items.length < min) {
      const errors = items.flatMap((r) => (r.ok ? [] : [r.error]));
      const category = mostCommon(errors.map((e) => e.category));
      fail(category, `${name}.success`, `${okCount} of ${items.length} succeeded (minimum share ${min})`, errors[0]?.message);
    }
  }

  function mostCommon(categories: ErrorCategory[]): ErrorCategory {
    const counts = new Map<ErrorCategory, number>();
    for (const c of categories) counts.set(c, (counts.get(c) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Unknown';
  }

  const pad = (box: BBox, deg: number): BBox => ({ south: box.south - deg, north: box.north + deg, west: box.west - deg, east: box.east + deg });

  // ---------------------------------------------------------------- search per area

  const hitsByArea = new Map<string, SearchHit[]>();
  const fullArea = areas.find((a) => a.kind === 'rural') ?? areas[0]!;
  // The fully searched area goes first, so the coverage audit has a complete set to check against.
  for (const area of [fullArea, ...areas.filter((a) => a !== fullArea)]) {
    // Other areas search one price band, enough to reach their minimum count on a small allowance.
    const query: SearchQuery = area === fullArea ? { area: { bbox: area.bbox } } : { area: { bbox: area.bbox }, nightlyPrice: { min: 100, max: 200 } };
    const allowance = area === fullArea ? ALLOWANCE.fullSearch : ALLOWANCE.areaSearch;
    const result = await run(`search.${area.id}`, allowance, (maxRequests) => client.search([query], { maxRequests }));
    if (!result) continue;
    const hits = result.items;
    hitsByArea.set(area.id, hits);
    for (const { error } of result.outcome.incomplete) {
      if (error.category === 'BudgetExhausted' && area !== fullArea) continue;
      fail(error.category === 'BudgetExhausted' ? 'Unknown' : error.category, `search.${area.id}.complete`, 'the search did not cover the whole area', error.message);
    }
    if (hits.length < area.minListings) {
      fail('ResponseChanged', `search.${area.id}.count`, `${hits.length} listings found, minimum ${area.minListings}`);
    }
    const outside = hits.filter((h) => h.listing.location && !inBox(pad(area.bbox, 0.01), h.listing.location.lat, h.listing.location.lng));
    if (outside.length > 0) fail('ResponseChanged', `search.${area.id}.coordinates`, `${outside.length} listings outside the area`);
    const priced = hits.filter((h) => h.listing.price?.total);
    if (hits.length > 0 && priced.length / hits.length < thresholds.starting.searchCardsWithPrice) {
      fail('ResponseChanged', `search.${area.id}.price`, `${priced.length} of ${hits.length} cards have a parsed price`);
    }
    const { min, max } = thresholds.ranges.nightlyPriceUsd;
    const badPrice = hits.filter((h) => h.listing.price?.nightly && (h.listing.price.nightly.amount < min || h.listing.price.nightly.amount > max));
    if (badPrice.length > 0) fail('ResponseChanged', `search.${area.id}.priceRange`, `${badPrice.length} nightly prices outside ${min}-${max}`);
  }

  // ---------------------------------------------------------------- coverage audit

  {
    const hits = hitsByArea.get(fullArea.id) ?? [];
    const found = new Set(hits.map((h) => h.listing.id));
    const centres = sampleEvenly(hits.filter((h) => h.listing.location), small ? 1 : thresholds.coverage.auditBoxes);
    let seen = 0;
    let missed = 0;
    for (const centre of centres) {
      const { lat, lng } = centre.listing.location!;
      const box = { south: lat - 0.005, north: lat + 0.005, west: lng - 0.01, east: lng + 0.01 };
      const result = await run('coverage', ALLOWANCE.coverage, (maxRequests) => client.search([{ area: { bbox: box } }], { maxRequests }));
      if (!result || result.outcome.incomplete.length > 0) continue;
      for (const hit of result.items) {
        if (!hit.listing.location || !inBox(fullArea.bbox, hit.listing.location.lat, hit.listing.location.lng)) continue;
        seen++;
        if (!found.has(hit.listing.id)) missed++;
      }
    }
    if (seen > 0 && missed / seen > thresholds.coverage.maxMissShare) {
      fail('ResponseChanged', 'search.coverage', `${missed} of ${seen} listings in audit boxes were missed by the full search`);
    }
  }

  // ---------------------------------------------------------------- filters

  /** Each filter whose effect the library can read back from search cards or listing pages. */
  // The whole dense area in a narrow price band: enough listings for every filter, few enough to fit on a page or two.
  const filterArea = allAreas.find((a) => a.kind === 'dense') ?? allAreas[0]!;
  const filterBox = filterArea.bbox;
  const FILTER_BAND = { min: 100, max: 105 };
  const FILTERS: { name: string; query: Partial<SearchQuery>; card?: (h: SearchHit) => boolean; page?: (l: Listing) => boolean }[] = [
    {
      name: 'nightlyPrice',
      query: { nightlyPrice: { min: 100, max: 110 } },
      // Card prices include fees; the filter applies before them.
      card: (h) => !h.listing.price?.nightly || (h.listing.price.nightly.amount >= 80 && h.listing.price.nightly.amount <= 200),
    },
    // Three-bedroom homes are rare in the cheap band, so this filter uses a higher one.
    { name: 'minBedrooms', query: { minBedrooms: 3, nightlyPrice: { min: 250, max: 260 } }, page: (l) => l.bedrooms?.count == null || l.bedrooms.count >= 3 },
    { name: 'propertyGroups', query: { propertyGroups: ['apartment'] }, page: (l) => l.propertyType === null || ['APARTMENT', 'CONDOMINIUM', 'SERVICED_APARTMENT', 'LOFT'].includes(l.propertyType) },
  ];
  for (const filter of small ? FILTERS.slice(0, 2) : FILTERS) {
    const query: SearchQuery = { area: { bbox: filterBox }, nightlyPrice: FILTER_BAND, ...filter.query };
    const result = await run(`filter.${filter.name}`, ALLOWANCE.filterSearch, (maxRequests) => client.search([query], { maxRequests }));
    if (!result) continue;
    if (result.items.length === 0) {
      fail('ResponseChanged', `filter.${filter.name}`, 'the filtered search returned no listings');
      continue;
    }
    if (filter.card) {
      const bad = result.items.filter((h) => !filter.card!(h));
      if (bad.length > 0) fail('ResponseChanged', `filter.${filter.name}`, `${bad.length} of ${result.items.length} results do not satisfy the filter`);
    }
    if (filter.page) {
      const ids = sampleEvenly(result.items, 2).map((h) => h.listing.id);
      const pages = await run(`filter.${filter.name}.pages`, ALLOWANCE.filterPages, (maxRequests) => client.listings(ids, { maxRequests }));
      const bad = (pages?.items ?? []).flatMap((r) => (r.ok && !filter.page!(r.value) ? [r.value.id] : []));
      if (bad.length > 0) fail('ResponseChanged', `filter.${filter.name}`, `listings ${bad.join(', ')} do not satisfy the filter`);
    }
  }

  // ---------------------------------------------------------------- fetches on sampled listings

  const listingResults: Result<string, Listing>[] = [];
  const sampled = new Map<Area, string[]>();
  for (const area of areas) {
    const ids = sampleEvenly(hitsByArea.get(area.id) ?? [], perArea).map((h) => h.listing.id);
    sampled.set(area, ids);
    const result = await run(`listings.${area.id}`, ALLOWANCE.listings, (maxRequests) => client.listings(ids, { maxRequests }));
    if (result) listingResults.push(...result.items);
  }
  successShare('listings', listingResults, thresholds.fetchSuccessShare.listings);

  const twoPerArea = [...sampled.values()].flatMap((ids) => ids.slice(0, small ? 1 : 2));
  const calendars = await run('calendars', ALLOWANCE.calendars, (maxRequests) => client.calendars(twoPerArea, { maxRequests }));
  if (calendars) {
    successShare('calendars', calendars.items, thresholds.fetchSuccessShare.calendars);
    const last = addDays(today, thresholds.ranges.calendarMonths * 31 + 2);
    for (const r of calendars.items) {
      if (!r.ok) continue;
      const bad = r.value.days.filter((d) => d.date < today || d.date > last);
      if (bad.length > 0) fail('ResponseChanged', 'calendars.range', `listing ${r.value.id}: ${bad.length} days outside the next 12 months`);
      if (r.value.days.length < 300) fail('ResponseChanged', 'calendars.length', `listing ${r.value.id}: only ${r.value.days.length} days`);
    }
  }

  const stays: Stay[] = [];
  for (const r of calendars?.items ?? []) {
    if (!r.ok) continue;
    const first = bookableStays(r.value, addDays(today, 2))[Symbol.iterator]().next();
    if (!first.done) stays.push(first.value);
  }
  const quotes = await run('priceQuotes', ALLOWANCE.priceQuotes, (maxRequests) => client.priceQuotes(stays, { maxRequests }));
  if (quotes) {
    successShare('priceQuotes', quotes.items, thresholds.fetchSuccessShare.priceQuotes);
    const { min, max } = thresholds.ranges.nightlyPriceUsd;
    for (const r of quotes.items) {
      if (!r.ok) continue;
      const nights = (Date.parse(r.input.checkOut) - Date.parse(r.input.checkIn)) / 86_400_000;
      const nightly = r.value.total.amount / nights;
      if (nightly < min || nightly > max) fail('ResponseChanged', 'priceQuotes.range', `listing ${r.input.id}: ${nightly.toFixed(2)} a night`);
    }
  }

  const reviews = await run('reviews', ALLOWANCE.reviews, (maxRequests) => client.reviews(twoPerArea, { limit: 24, maxRequests }));
  if (reviews) {
    successShare('reviews', reviews.items, thresholds.fetchSuccessShare.reviews);
    const now = Date.now();
    for (const r of reviews.items) {
      if (!r.ok) continue;
      const future = r.value.reviews.filter((v) => Date.parse(v.createdAt) > now + 86_400_000);
      if (future.length > 0) fail('ResponseChanged', 'reviews.range', `listing ${r.value.id}: ${future.length} reviews dated in the future`);
    }
  }

  // ---------------------------------------------------------------- hosts

  // A library without hosts(), as the benchmark's base can be, skips this stage.
  if ('hosts' in client) {
    /** Each sampled listing's host, and the listing it was found from. */
    const foundFrom = new Map<string, string>();
    for (const r of listingResults) {
      if (r.ok && r.value.host && twoPerArea.includes(r.value.id) && !foundFrom.has(r.value.host.id)) foundFrom.set(r.value.host.id, r.value.id);
    }
    const hosts = await run('hosts', ALLOWANCE.hosts, (maxRequests) => client.hosts([...foundFrom.keys()], { maxRequests }));
    if (hosts) {
      successShare('hosts', hosts.items, thresholds.fetchSuccessShare.hosts);
      const fetched = hosts.items.flatMap((r) => (r.ok ? [r.value] : []));
      const lists = (h: HostProfile) => h.listings.some((l) => l.id === foundFrom.get(h.id));
      const mismatched = fetched.filter((h) => !lists(h) || h.listings.length !== h.listingCount);
      if (fetched.length > 0 && 1 - mismatched.length / fetched.length < thresholds.hostListings) {
        const detail = mismatched.map((h) => `host ${h.id}: ${h.listings.length} listings of ${h.listingCount}, ${lists(h) ? 'including' : 'without'} listing ${foundFrom.get(h.id)}`).join('; ');
        fail('ResponseChanged', 'hosts.listings', `${mismatched.length} of ${fetched.length} host profiles miss the listing they were found from, or list a different number than their count`, detail);
      }
    }
  }

  // ---------------------------------------------------------------- fill rates

  const listings = listingResults.flatMap((r) => (r.ok ? [r.value] : []));
  for (const area of areas) {
    const ids = new Set(sampled.get(area));
    const areaListings = listings.filter((l) => ids.has(l.id));
    const box = pad(area.bbox, 0.01);
    const outside = areaListings.filter((l) => l.location && !inBox(box, l.location.lat, l.location.lng));
    if (outside.length > 0) fail('ResponseChanged', `listings.${area.id}.coordinates`, `${outside.length} listing pages place the listing outside the area`);
  }
  const rates = fillRates(listings);
  if (!blocked) failures.push(...checkFillRates(rates, history, thresholds));
  for (const n of checkClosedSets(listings, thresholds)) {
    notices.push(n);
    log(`  NOTICE [${n.category}] ${n.check}: ${n.message}`);
    if (n.detail !== undefined) log(`    detail: ${oneLine(n.detail)}`);
  }

  // ---------------------------------------------------------------- registration

  const registrationArea = areas.find((a) => a.id === thresholds.registration.area);
  if (registrationArea && !blocked) {
    const ids = new Set(sampled.get(registrationArea));
    failures.push(...checkRegistration(listings.filter((l) => ids.has(l.id)), thresholds));
  }

  // ---------------------------------------------------------------- sustained load

  /**
   * A batch the size callers run, well past the volume at which Airbnb refuses
   * an IP address that goes too fast: a new default client searches an area,
   * then fetches the listing and the calendar of each of its first `ids`
   * listings. Every item must end ok or NotFound, no call may end early, and
   * the stage must run at `minRequestsPerSecond` or faster. Only exchanges
   * other than a 200 are logged and recorded, which keeps both small.
   */
  const sustainedRecordings: Recording[] = [];
  async function sustainedLoad(): Promise<void> {
    const bar = thresholds.sustained;
    const area = allAreas.find((a) => a.id === bar.area);
    if (!area) {
      fail('Unknown', 'sustained', `no reference area ${bar.area}`);
      return;
    }
    const inner = loggingTransport(impitTransport(), true);
    const sustainedTransport: Transport = async (request, signal) => {
      const response = await inner(request, signal);
      if (response.status !== 200) {
        sustainedRecordings.push({ recordedAt: new Date().toISOString(), request: { ...request, headers: { ...request.headers } }, response: { ...response, headers: { ...response.headers } } });
      }
      return response;
    };
    const sustainedClient = createClient(trace ? { transport: sustainedTransport, trace } : { transport: sustainedTransport });
    const started = Date.now();
    const all = sustainedBudget.limit;
    const search = await run(`sustained.search.${area.id}`, all, (maxRequests) => sustainedClient.search([{ area: { bbox: area.bbox } }], { maxRequests }), sustainedBudget);
    if (!search) return;
    const ids = [...new Set(search.items.map((h) => h.listing.id))].slice(0, bar.ids);
    if (ids.length < bar.ids) fail('ResponseChanged', 'sustained.search', `the search found ${ids.length} listings, fewer than the ${bar.ids} the stage needs`);
    const fetched: [string, Result<string, unknown>[]][] = [];
    const listingsRun = await run('sustained.listings', all, (maxRequests) => sustainedClient.listings(ids, { maxRequests }), sustainedBudget);
    if (listingsRun) fetched.push(['sustained.listings', listingsRun.items]);
    const calendarsRun = await run('sustained.calendars', all, (maxRequests) => sustainedClient.calendars(ids, { maxRequests }), sustainedBudget);
    if (calendarsRun) fetched.push(['sustained.calendars', calendarsRun.items]);
    for (const [name, items] of fetched) {
      const errors = items.flatMap((r) => (r.ok || r.error.category === 'NotFound' ? [] : [r.error]));
      if (errors.length > 0) fail(mostCommon(errors.map((e) => e.category)), name, `${errors.length} of ${items.length} failed`, errors[0]!.message);
    }
    const seconds = (Date.now() - started) / 1000;
    const pace = sustainedBudget.used / seconds;
    log(`sustained: ${sustainedBudget.used} requests in ${seconds.toFixed(0)} s, ${pace.toFixed(2)} a second`);
    if (!blocked && pace < bar.minRequestsPerSecond) {
      fail('Unknown', 'sustained.pace', `${sustainedBudget.used} requests in ${seconds.toFixed(0)} s: ${pace.toFixed(2)} a second, below the minimum ${bar.minRequestsPerSecond}`);
    }
  }
  /** A block in the checks, not in the sustained stage, which runs after them all. */
  const checksBlocked = blocked;
  if (sustained) {
    if (blocked) log('sustained: skipped, the run is blocked');
    else await sustainedLoad();
  }

  // ---------------------------------------------------------------- report

  // A block in the checks explains every other failure in them (empty
  // searches, missing fields), so only the block is reported: anything else
  // would send the agent after a symptom of it.
  const reported = checksBlocked ? failures.filter((f) => f.category === 'Blocked' && !f.check.endsWith('.complete')) : failures;
  const report: Report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    small,
    requests: checksBudget.used + sustainedBudget.used,
    passed: reported.length === 0,
    failures: reported,
    notices,
    fillRates: checksBlocked ? null : rates,
  };

  log('');
  log(`${report.passed ? 'PASSED' : 'FAILED'}: ${report.requests} requests; ${reported.length} failures reported`);
  for (const f of reported) {
    log(`  [${f.category}] ${f.check}: ${f.message}`);
    if (f.detail !== undefined) log(`    detail: ${oneLine(f.detail)}`);
  }
  if (notices.length > 0) log(`${notices.length} notices for the maintainer, which do not fail the run: ${notices.map((n) => n.check).join(', ')}`);
  const unreported = failures.filter((f) => !reported.includes(f));
  if (unreported.length > 0) {
    log(`  ${unreported.length} more failures are left out of the report, since the block explains them:`);
    for (const f of unreported) log(`    [${f.category}] ${f.check}: ${f.message}`);
  }
  return { report, recordings: [...transport.recordings(), ...sustainedRecordings], log: logLines };
}
