/**
 * Characterizes Airbnb's refusal of one IP address. Gets listing ids through a
 * default client, waits for its requests to leave the rolling minute, then
 * sends listing requests at a fixed pace, without the client's pacing, until
 * Airbnb first refuses one or the duration runs out. After a refusal it probes
 * until the refusal clears, to measure how long it lasts.
 *
 *   node scripts/sustained-load/diagnose.ts --rps <n> [--area <id>] [--duration <s>] [--out <dir>]
 *
 * --rps       the fixed pace, in requests a second.
 * --duration  the longest it sends at that pace, in seconds. Default: 480.
 * --probes    seconds after the refusal to probe at, comma-separated. Default: 15,60,300,600,1200,1800.
 * --out       default .sustained-load/diagnose. Writes findings.json, summary.md and
 *             exchanges.json.gz: the first refused exchange and every probe, bodies included.
 *
 * Each probe sends a listing request with the same key, one with a freshly
 * fetched key, one on a new transport (a new connection, no shared state), a
 * calendar request, a /rooms/<id> page and the homepage, so the findings show
 * what the refusal covers and whether a key or a connection clears it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { LOCALE, ORIGIN, graphqlRequest, htmlRequest, parseApiKey } from '../../src/airbnb.ts';
import { header } from '../../src/classify.ts';
import { safeToday } from '../../src/dates.ts';
import { createClient } from '../../src/entry-native.ts';
import { calendarVariables } from '../../src/products/calendar.ts';
import { listingVariables } from '../../src/products/listing.ts';
import { impitTransport } from '../../src/transport/impit.ts';
import type { Recording } from '../../src/testing/index.ts';
import type { Transport, TransportRequest, TransportResponse } from '../../src/types.ts';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const rps = Number(flag('--rps'));
if (!(rps > 0)) throw new Error('--rps must be a positive number');
const areaId = flag('--area') ?? 'anchorage-ak';
const durationMs = Number(flag('--duration') ?? 480) * 1000;
const outDir = resolve(flag('--out') ?? '.sustained-load/diagnose');
/** Probe times after the first refusal. */
const PROBES_MS = (flag('--probes') ?? '15,60,300,600,1200,1800').split(',').map((s) => Number(s) * 1000);
const CONCURRENCY = 8;
const WINDOW_MS = 60_000;

const root = new URL('../../', import.meta.url);
const { areas } = JSON.parse(readFileSync(new URL('contract/reference-areas.json', root), 'utf8')) as {
  areas: { id: string; bbox: { south: number; west: number; north: number; east: number } }[];
};
const area = areas.find((a) => a.id === areaId);
if (!area) throw new Error(`no reference area ${areaId}`);
mkdirSync(outDir, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const exchanges: (Recording & { label: string })[] = [];
const transport = impitTransport();
const homepage = () => htmlRequest(`${ORIGIN}/?locale=${LOCALE}`);
const listing = (id: string, key: string) => graphqlRequest('StaysPdpSections', listingVariables(id), key, 'USD');
const calendar = (id: string, key: string) => graphqlRequest('PdpAvailabilityCalendarV2Query', calendarVariables(id, safeToday(Date.now()), 12), key, 'USD');

async function send(t: Transport, request: TransportRequest, label: string | null): Promise<TransportResponse> {
  try {
    const response = await t(request, AbortSignal.timeout(30_000));
    if (label) exchanges.push({ label, recordedAt: new Date().toISOString(), request, response });
    return response;
  } catch (error) {
    return { status: 0, headers: {}, body: String(error) };
  }
}

const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(0)} s`;

// The ids, through a default client, as a caller gets them.
const search = await createClient({ transport }).search([{ area: { bbox: area.bbox } }]).all();
const ids = [...new Set(search.items.map((h) => h.listing.id))];
console.log(`${elapsed()}: ${ids.length} ids from ${search.outcome.requests} search requests`);
if (ids.length === 0) throw new Error('the search found no listings');
const key = parseApiKey((await send(transport, homepage(), null)).body);
// The search's requests leave the rolling minute, so only the fixed pace counts.
await sleep(WINDOW_MS + 30_000);

// ---------------------------------------------------------------- at a fixed pace

const sends: { at: number; status: number }[] = [];
let refusal: { at: number; response: TransportResponse; request: TransportRequest } | null = null;
let slotAt = Date.now();
const paceStart = slotAt;
let next = 0;
async function slot(): Promise<void> {
  const at = Math.max(slotAt, Date.now());
  slotAt = at + 1000 / rps;
  await sleep(at - Date.now());
}
async function worker(): Promise<void> {
  for (;;) {
    await slot();
    if (refusal || Date.now() - paceStart >= durationMs) return;
    const request = listing(ids[next++ % ids.length]!, key);
    const at = Date.now();
    const response = await send(transport, request, null);
    sends.push({ at, status: response.status });
    if (response.status !== 200 && !refusal) refusal = { at, response, request };
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
const paceMs = Date.now() - paceStart;
const refused = refusal as { at: number; response: TransportResponse; request: TransportRequest } | null;
if (refused) exchanges.push({ label: 'first refusal', recordedAt: new Date(refused.at).toISOString(), request: refused.request, response: refused.response });

const statuses = (list: { status: number }[]) => Object.fromEntries([...new Set(list.map((s) => s.status))].map((s) => [s, list.filter((x) => x.status === s).length]));
const findings: Record<string, unknown> = {
  area: area.id,
  rps,
  durationMs,
  sent: { requests: sends.length, ms: paceMs, statuses: statuses(sends) },
  refusal: refused && {
    status: refused.response.status,
    safetyNet: header(refused.response.headers, 'x-airbnb-safety-net') ?? null,
    body: refused.response.body.slice(0, 300),
    afterRequests: sends.filter((s) => s.at <= refused.at).length,
    afterMs: refused.at - paceStart,
    inMinuteBefore: sends.filter((s) => s.at > refused.at - WINDOW_MS && s.at <= refused.at).length,
  },
  probes: [] as unknown[],
  clearedAfterMs: null as number | null,
};
console.log(`${elapsed()}: ${sends.length} requests at ${rps}/s in ${(paceMs / 1000).toFixed(0)} s; ${refused ? `refused with HTTP ${refused.response.status}` : 'no refusal'}`);

// ---------------------------------------------------------------- how long the refusal lasts

if (refused) {
  const id = ids[0]!;
  for (const waitMs of PROBES_MS) {
    await sleep(refused.at + waitMs - Date.now());
    const label = (what: string) => `probe +${waitMs / 1000} s: ${what}`;
    const sameKey = await send(transport, listing(id, key), label('StaysPdpSections, same key'));
    const otherOperation = await send(transport, calendar(id, key), label('PdpAvailabilityCalendarV2Query, same key'));
    const page = await send(transport, htmlRequest(`${ORIGIN}/rooms/${id}`), label('/rooms page'));
    const home = await send(transport, homepage(), label('homepage'));
    let freshKey: number | null = null;
    try {
      freshKey = (await send(transport, listing(id, parseApiKey(home.body)), label('StaysPdpSections, fresh key'))).status;
    } catch {
      // The homepage had no key; its status is recorded.
    }
    const newTransport = (await send(impitTransport(), listing(id, key), label('StaysPdpSections, new transport'))).status;
    const probe = { afterMs: waitMs, sameKey: sameKey.status, otherOperation: otherOperation.status, roomsPage: page.status, homepage: home.status, freshKey, newTransport };
    (findings.probes as unknown[]).push(probe);
    console.log(`${elapsed()}: ${JSON.stringify(probe)}`);
    if (sameKey.status === 200) {
      findings.clearedAfterMs = waitMs;
      break;
    }
  }
}

writeFileSync(join(outDir, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`);
writeFileSync(join(outDir, 'exchanges.json.gz'), gzipSync(JSON.stringify(exchanges)));
const r = findings.refusal as { status: number; safetyNet: string | null; afterRequests: number; afterMs: number; inMinuteBefore: number } | null;
const probes = findings.probes as Record<string, unknown>[];
const lastProbe = PROBES_MS[PROBES_MS.length - 1]! / 1000;
const summary = [
  `### Refusal at ${rps} requests/s: ${r ? `HTTP ${r.status} after ${r.afterRequests} requests` : 'none'}`,
  '',
  r
    ? `Refused after ${r.afterRequests} requests in ${(r.afterMs / 1000).toFixed(0)} s, ${r.inMinuteBefore} in the minute before it; safety-net header: ${r.safetyNet ?? 'absent'}. ${findings.clearedAfterMs === null ? `Not cleared within ${lastProbe} s.` : `Cleared ${Number(findings.clearedAfterMs) / 1000} s after it.`}`
    : `${sends.length} requests in ${(paceMs / 1000).toFixed(0)} s, all ${Object.keys(statuses(sends)).join(', ')}.`,
  '',
  ...(probes.length > 0
    ? [
        '| after | same key | calendar | /rooms page | homepage | fresh key | new transport |',
        '| ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...probes.map((p) => `| ${Number(p.afterMs) / 1000} s | ${p.sameKey} | ${p.otherOperation} | ${p.roomsPage} | ${p.homepage} | ${p.freshKey ?? '-'} | ${p.newTransport} |`),
      ]
    : []),
  '',
];
writeFileSync(join(outDir, 'summary.md'), summary.join('\n'));
console.log(summary.join('\n'));
