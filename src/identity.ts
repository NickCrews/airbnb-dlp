/**
 * Request identity and pacing: what every request says about itself and how
 * fast requests go. The repair agent may change these to match a current
 * browser, and may set the pace anywhere up to what Airbnb allows (AGENTS.md).
 * The TLS fingerprint lives in the transport (src/transport/).
 */

export const ORIGIN = 'https://www.airbnb.com';
/** Display text is requested in English so it parses the same everywhere. */
export const LOCALE = 'en';

export const HTML_HEADERS: Readonly<Record<string, string>> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': LOCALE,
};

export const JSON_HEADERS: Readonly<Record<string, string>> = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'Accept-Language': LOCALE,
};

/**
 * The pace. A client starts at INITIAL_REQUESTS_PER_SECOND and adapts from
 * Airbnb's responses (src/scheduler.ts): faster while requests are served
 * normally, half as fast on a rate limit. DEFAULT_REQUESTS_PER_SECOND and
 * DEFAULT_CONCURRENCY are ceilings on how hard one client pushes, not
 * estimates of Airbnb's limit; callers can only lower them. The live check and
 * the benchmark run at these defaults.
 *
 * DEFAULT_BUCKET_CAPACITY and DEFAULT_BUCKET_REFILL_PER_SECOND come from
 * measurements (research/rate-limit/model.json). From GitHub's runners, Airbnb
 * refuses an IP address once it sends about 1,265 requests of one operation in
 * 5 minutes, or about 125 in 12 seconds: its safety net, a 401 on every API
 * operation for longer than 30 minutes. A client's starts draw on a token
 * bucket of this capacity and refill rate, which stays below 85% of each
 * measured window.
 */
export const INITIAL_REQUESTS_PER_SECOND = 2;
export const DEFAULT_REQUESTS_PER_SECOND = 20;
export const DEFAULT_CONCURRENCY = 8;
export const DEFAULT_BUCKET_CAPACITY = 40;
export const DEFAULT_BUCKET_REFILL_PER_SECOND = 3.3;
