/**
 * The sustained-load live test: one default client runs a batch well past the
 * request volume where Airbnb starts refusing an IP, the way a caller does,
 * and checks the outcome against the bar in contract/sustained-load.json.
 *
 *   node scripts/sustained-load.ts [--area <id>] [--ids <n>] [--min-rps <n>] [--out <dir>]
 *
 * --area, --ids and --min-rps default to the contract's; another value is for
 * exploring, not for passing the bar.
 * --out  default .rate-limit/sustained. Writes report.json, summary.md, trace.ndjson,
 *        and refusals.json.gz: the full exchange of every response that was not a 200.
 *
 * It passes when every listing and calendar ends ok or NotFound, no call ends
 * early, and the whole batch runs at the minimum pace or faster. Exit code 0 on
 * a pass. Runner IP addresses are shared, and one can come already refused:
 * the run first sends one listing request, and if that is refused it reports
 * the IP address as unusable (`unusable` in report.json, exit code 1) without
 * judging the client.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LOCALE, ORIGIN, graphqlRequest, htmlRequest, parseApiKey } from '../src/airbnb.ts';
import { createClient } from '../src/entry-native.ts';
import { listingVariables } from '../src/products/listing.ts';
import { impitTransport } from '../src/transport/impit.ts';
import type { Recording } from '../src/testing/index.ts';
import type { Outcome, Result, TraceEvent, Transport } from '../src/types.ts';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = new URL('../', import.meta.url);
/** A listing from the recorded fixtures, for the check before the client starts. */
const FIRST_FIXTURE_LISTING = (JSON.parse(gunzipSync(readFileSync(new URL('fixtures/listings/anchorage-ak.json.gz', root))).toString()) as { inputs: string[] }).inputs[0]!;
const bar = JSON.parse(readFileSync(new URL('contract/sustained-load.json', root), 'utf8')) as { area: string; ids: number; minRequestsPerSecond: number };
const areaId = flag('--area') ?? bar.area;
const idCount = Number(flag('--ids') ?? bar.ids);
const minRps = Number(flag('--min-rps') ?? bar.minRequestsPerSecond);
const outDir = resolve(flag('--out') ?? '.rate-limit/sustained');

const { areas } = JSON.parse(readFileSync(new URL('contract/reference-areas.json', root), 'utf8')) as {
  areas: { id: string; bbox: { south: number; west: number; north: number; east: number } }[];
};
const area = areas.find((a) => a.id === areaId);
if (!area) throw new Error(`no reference area ${areaId}`);

mkdirSync(outDir, { recursive: true });
const lines: string[] = [];
function log(line = ''): void {
  console.log(line);
  lines.push(line);
}

/** Every response that was not a 200, in full. */
const refusals: Recording[] = [];
function keepRefusals(inner: Transport): Transport {
  return async (request, signal) => {
    const response = await inner(request, signal);
    if (response.status !== 200) {
      refusals.push({
        recordedAt: new Date().toISOString(),
        request: { ...request, headers: { ...request.headers } },
        response: { ...response, headers: { ...response.headers } },
      });
    }
    return response;
  };
}

// One request before the client starts: is this IP address refused already?
{
  const raw = impitTransport();
  const home = await raw(htmlRequest(`${ORIGIN}/?locale=${LOCALE}`), AbortSignal.timeout(30_000));
  let status: number | null = null;
  try {
    const key = parseApiKey(home.body);
    status = (await raw(graphqlRequest('StaysPdpSections', listingVariables(FIRST_FIXTURE_LISTING), key, 'USD'), AbortSignal.timeout(30_000))).status;
  } catch {
    // No key on the homepage: refused too.
  }
  if (status !== 200) {
    const unusable = { homepage: home.status, listing: status };
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify({ area: area.id, passed: false, unusable, problems: [`this IP address was refused before the client sent anything: ${JSON.stringify(unusable)}`], requests: 0, requestsPerSecond: 0, statuses: {} }, null, 2)}\n`);
    writeFileSync(join(outDir, 'summary.md'), `### Sustained load: inconclusive\n\nThis runner's IP address was refused before the client sent anything: \`${JSON.stringify(unusable)}\`.\n`);
    console.log(`INCONCLUSIVE: this IP address was refused before the client sent anything: ${JSON.stringify(unusable)}`);
    process.exit(1);
  }
}

const trace: TraceEvent[] = [];
const client = createClient({ transport: keepRefusals(impitTransport()), trace: (e) => trace.push(e) });
const started = Date.now();

function describe<I>(name: string, outcome: Outcome<I>, results: Result<I, unknown>[] | null): string[] {
  const problems: string[] = [];
  if (outcome.error) problems.push(`${name} ended early: ${outcome.error.category}: ${outcome.error.message}`);
  if (results) {
    const bad = results.flatMap((r) => (!r.ok && r.error.category !== 'NotFound' ? [r] : []));
    const byCategory = new Map<string, number>();
    for (const r of bad) if (!r.ok) byCategory.set(r.error.category, (byCategory.get(r.error.category) ?? 0) + 1);
    if (bad.length > 0) {
      const first = bad[0]!;
      problems.push(`${name}: ${bad.length} of ${results.length} failed (${[...byCategory].map(([c, n]) => `${n} ${c}`).join(', ')}); first: ${first.ok ? '' : first.error.message.slice(0, 300)}`);
    }
  }
  const ok = results ? results.filter((r) => r.ok).length : 0;
  const notFound = results ? results.filter((r) => !r.ok && r.error.category === 'NotFound').length : 0;
  log(`${name}: ${results ? `${ok} ok, ${notFound} not found, ` : ''}${outcome.requests} requests, ${((Date.now() - started) / 1000).toFixed(0)} s in`);
  return problems;
}

const problems: string[] = [];
log(`search ${area.id}`);
const search = await client.search([{ area: { bbox: area.bbox } }]).all();
problems.push(...describe('search', search.outcome, null));
const ids = [...new Set(search.items.map((h) => h.listing.id))].slice(0, idCount);
log(`${ids.length} ids from ${search.items.length} hits`);
if (ids.length < idCount) problems.push(`the search found ${ids.length} listings, fewer than the ${idCount} asked for`);

const listings = await client.listings(ids).all();
problems.push(...describe('listings', listings.outcome, listings.items));
const calendars = await client.calendars(ids).all();
problems.push(...describe('calendars', calendars.outcome, calendars.items));

// ---------------------------------------------------------------- measurement

const requests = trace.filter((e) => e.type === 'request');
const responses = trace.flatMap((e) => (e.type === 'response' ? [e] : []));
const firstAt = requests[0]?.at ?? started;
const lastAt = trace.at(-1)?.at ?? Date.now();
const wallMs = lastAt - firstAt;
const rps = requests.length / (wallMs / 1000);
if (!(rps >= minRps)) problems.push(`overall pace ${rps.toFixed(2)} requests/s, below the minimum ${minRps}`);

const statuses: Record<string, number> = {};
for (const r of responses) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
const slowdowns = trace.flatMap((e) => (e.type === 'pace' && e.reason === 'rate-limited' ? [e] : []));
const pausedMs = slowdowns.reduce((sum, e) => sum + e.pauseMs, 0);
const lastMinute = requests.filter((e) => e.at > lastAt - 60_000).length;
const pace = [...trace].reverse().find((e) => e.type === 'pace');

const report = {
  area: area.id,
  ids: ids.length,
  passed: problems.length === 0,
  problems,
  startedAt: new Date(started).toISOString(),
  wallMs,
  requests: requests.length,
  requestsPerSecond: rps,
  statuses,
  refusals: responses.filter((r) => r.status !== 200).length,
  slowdowns: slowdowns.length,
  pausedMs,
  settledRequestsPerSecond: { lastMinute: lastMinute / 60, scheduler: pace?.type === 'pace' ? pace.requestsPerSecond : null },
};

writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(outDir, 'trace.ndjson'), trace.map((e) => JSON.stringify(e)).join('\n') + '\n');
writeFileSync(join(outDir, 'refusals.json.gz'), gzipSync(JSON.stringify(refusals)));

log('');
log(`${report.passed ? 'PASSED' : 'FAILED'}: ${requests.length} requests in ${(wallMs / 1000).toFixed(0)} s, ${rps.toFixed(2)} requests/s`);
log(`statuses: ${Object.entries(statuses).map(([s, n]) => `${s}: ${n}`).join(', ')}`);
log(`slowdowns: ${slowdowns.length}, paused ${(pausedMs / 1000).toFixed(0)} s in all; last minute ${lastMinute} requests`);
for (const p of problems) log(`  ${p}`);

const summary = [
  `### Sustained load: ${report.passed ? 'passed' : 'failed'}`,
  '',
  `| area | ids | requests | wall | requests/s | statuses | slowdowns | paused | last minute |`,
  `| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |`,
  `| ${area.id} | ${ids.length} | ${requests.length} | ${(wallMs / 1000).toFixed(0)} s | ${rps.toFixed(2)} | ${Object.entries(statuses).map(([s, n]) => `${s}: ${n}`).join(', ')} | ${slowdowns.length} | ${(pausedMs / 1000).toFixed(0)} s | ${lastMinute} |`,
  '',
  ...problems.map((p) => `- ${p.replace(/\s+/g, ' ')}`),
  '',
];
writeFileSync(join(outDir, 'summary.md'), summary.join('\n'));
writeFileSync(join(outDir, 'log.txt'), `${lines.join('\n')}\n`);
process.exitCode = report.passed ? 0 : 1;
