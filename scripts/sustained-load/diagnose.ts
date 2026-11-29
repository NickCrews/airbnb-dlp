/**
 * What Airbnb's refusal of a sustained batch means. Sends listing requests at
 * a fixed pace, without the client's pacing, until Airbnb first refuses one,
 * then probes at increasing waits to tell the explanations apart:
 *
 * - rate limit: the same key works again after a wait;
 * - key invalidated: a freshly fetched key works while the old one does not;
 * - session: a new transport (new connection, no shared state) works while the old one does not;
 * - IP refused: nothing works within the probes.
 *
 * Each probe also tries another operation, a /rooms/<id> page and the homepage.
 *
 *   node scripts/sustained-load/diagnose.ts [--area <id>] [--rps <n>] [--max <n>] [--out <dir>]
 *
 * --rps  the fixed pace until the first refusal. Default: 20, the client's ceiling.
 * --max  the most requests sent before giving up on a refusal. Default: 1500.
 * --out  default .sustained-load/diagnose. Writes findings.json, summary.md and
 *        exchanges.json.gz: every exchange of the first refusal and the probes, bodies included.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { LOCALE, ORIGIN, graphqlRequest, htmlRequest, parseApiKey } from '../../src/airbnb.ts';
import { safeToday } from '../../src/dates.ts';
import { createClient } from '../../src/entry-native.ts';
import { calendarVariables } from '../../src/products/calendar.ts';
import { listingVariables } from '../../src/products/listing.ts';
import { impitTransport } from '../../src/transport/impit.ts';
import type { Recording } from '../../src/testing/index.ts';
import type { Transport, TransportRequest } from '../../src/types.ts';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const areaId = flag('--area') ?? 'anchorage-ak';
const rps = Number(flag('--rps') ?? 20);
const max = Number(flag('--max') ?? 1500);
const outDir = resolve(flag('--out') ?? '.sustained-load/diagnose');
/** Probe times after the first refusal. */
const PROBES_MS = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000];
const CONCURRENCY = 8;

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

async function send(t: Transport, request: TransportRequest, label: string | null): Promise<{ status: number; body: string }> {
  try {
    const response = await t(request, AbortSignal.timeout(30_000));
    if (label) exchanges.push({ label, recordedAt: new Date().toISOString(), request, response });
    return response;
  } catch (error) {
    return { status: 0, body: String(error) };
  }
}

const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(0)} s`;

// The ids, through a default client, as a caller gets them.
const search = await createClient({ transport }).search([{ area: { bbox: area.bbox } }]).all();
const ids = [...new Set(search.items.map((h) => h.listing.id))];
console.log(`${elapsed()}: ${ids.length} ids from ${search.outcome.requests} search requests`);
if (ids.length === 0) throw new Error('the search found no listings');

const home = await send(transport, homepage(), null);
const key = parseApiKey(home.body);

// ---------------------------------------------------------------- until the first refusal

const sends: { at: number; status: number }[] = [];
let firstRefusal: { at: number; index: number; status: number } | null = null;
let next = 0;
let slotAt = Date.now();
/** Waits for the next start at the fixed pace. */
async function slot(): Promise<void> {
  const at = Math.max(slotAt, Date.now());
  slotAt = at + 1000 / rps;
  await sleep(at - Date.now());
}
async function worker(): Promise<void> {
  for (;;) {
    await slot();
    if (firstRefusal || next >= max) return;
    const index = next++;
    const id = ids[index % ids.length]!;
    const at = Date.now();
    const { status } = await send(transport, listing(id, key), null);
    sends.push({ at, status });
    if (status !== 200 && !firstRefusal) {
      firstRefusal = { at, index, status };
      await send(transport, listing(id, key), `first refusal (resent): StaysPdpSections, same key`);
    }
  }
}
const blastStart = Date.now();
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
const blastMs = Date.now() - blastStart;

const refusal = firstRefusal as { at: number; index: number; status: number } | null;
const findings: Record<string, unknown> = {
  area: area.id,
  rps,
  searchRequests: search.outcome.requests,
  blast: {
    requests: sends.length,
    ms: blastMs,
    statuses: Object.fromEntries([...new Set(sends.map((s) => s.status))].map((s) => [s, sends.filter((x) => x.status === s).length])),
  },
  firstRefusal: refusal && {
    afterRequests: refusal.index + 1 + search.outcome.requests + 1,
    status: refusal.status,
    inMinuteBefore: sends.filter((s) => s.at > refusal.at - 60_000 && s.at <= refusal.at).length,
  },
  probes: [] as unknown[],
  verdict: 'no refusal',
};

// ---------------------------------------------------------------- probes

if (refusal) {
  console.log(`${elapsed()}: first refusal, HTTP ${refusal.status}, after ${refusal.index + 1} listing requests`);
  const id = ids[0]!;
  for (const waitMs of PROBES_MS) {
    await sleep(refusal.at + waitMs - Date.now());
    const label = (what: string) => `probe +${waitMs / 1000} s: ${what}`;
    const sameKey = await send(transport, listing(id, key), label('StaysPdpSections, same key'));
    const otherOperation = await send(transport, calendar(id, key), label('PdpAvailabilityCalendarV2Query, same key'));
    const page = await send(transport, htmlRequest(`${ORIGIN}/rooms/${id}`), label('/rooms page'));
    const fresh = await send(transport, homepage(), label('homepage'));
    let freshKeyStatus: number | null = null;
    let freshKeyDiffers: boolean | null = null;
    try {
      const freshKey = parseApiKey(fresh.body);
      freshKeyDiffers = freshKey !== key;
      freshKeyStatus = (await send(transport, listing(id, freshKey), label('StaysPdpSections, fresh key'))).status;
    } catch {
      // The homepage had no key; its status is recorded.
    }
    const newTransport = await send(impitTransport(), listing(id, key), label('StaysPdpSections, same key, new transport'));
    const probe = {
      afterMs: waitMs,
      sameKey: sameKey.status,
      otherOperation: otherOperation.status,
      roomsPage: page.status,
      homepage: fresh.status,
      freshKey: freshKeyStatus,
      freshKeyDiffers,
      newTransport: newTransport.status,
    };
    (findings.probes as unknown[]).push(probe);
    console.log(`${elapsed()}: ${JSON.stringify(probe)}`);
    if (sameKey.status === 200) {
      findings.verdict = `rate limit: the same key works again ${waitMs / 1000} s after the first refusal`;
      break;
    }
    if (freshKeyStatus === 200) {
      findings.verdict = `key invalidated: a fresh key works ${waitMs / 1000} s after the first refusal while the old one does not`;
      break;
    }
    if (newTransport.status === 200) {
      findings.verdict = `session: a new transport works ${waitMs / 1000} s after the first refusal while the old one does not`;
      break;
    }
    findings.verdict = `IP refused: nothing works within ${waitMs / 1000} s of the first refusal`;
  }
}

writeFileSync(join(outDir, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`);
writeFileSync(join(outDir, 'exchanges.json.gz'), gzipSync(JSON.stringify(exchanges)));
const probes = findings.probes as Record<string, unknown>[];
const summary = [
  `### Refusal diagnostic: ${String(findings.verdict)}`,
  '',
  `${sends.length} listing requests at ${rps}/s in ${(blastMs / 1000).toFixed(0)} s, after ${search.outcome.requests} search requests. First refusal: ${refusal ? `HTTP ${refusal.status} after ${refusal.index + 1} listing requests, ${(findings.firstRefusal as { inMinuteBefore: number }).inMinuteBefore} in the minute before it` : 'none'}.`,
  '',
  ...(probes.length > 0
    ? [
        '| after | same key | calendar, same key | /rooms page | homepage | fresh key | key changed | new transport |',
        '| ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |',
        ...probes.map((p) => `| ${Number(p.afterMs) / 1000} s | ${p.sameKey} | ${p.otherOperation} | ${p.roomsPage} | ${p.homepage} | ${p.freshKey ?? '-'} | ${p.freshKeyDiffers ?? '-'} | ${p.newTransport} |`),
      ]
    : []),
  '',
];
writeFileSync(join(outDir, 'summary.md'), summary.join('\n'));
console.log(summary.join('\n'));
