/**
 * One rate-limit experiment: sends listing requests by a plan, without the
 * client's pacing, until Airbnb refuses one or the plan ends, then probes
 * until the refusal clears. Run each experiment on an IP address of its own:
 * a refusal lasts longer than 30 minutes and spoils any later experiment there.
 *
 *   node research/rate-limit/scripts/experiment.ts --plan '<json>' [--out <dir>]
 *   node research/rate-limit/scripts/experiment.ts --plan-file <file> --name <name> [--out <dir>]
 *
 * A plan is { name, phases, maxSeconds?, probes? }:
 *   phases      in order. { rps, requests } or { rps, seconds } sends at a pace for a count or a time;
 *               { waitSeconds } sends nothing; a last { rps } runs until a refusal or maxSeconds.
 *               A sending phase takes `operations`, the requests it cycles through:
 *               "listing" (StaysPdpSections, the default), "calendar" or "page" (/rooms/<id>).
 *   maxSeconds  the longest the phases run. Default: 300.
 *   probes      seconds after the refusal to probe at. Default: [15].
 * e.g. {"name":"burst80-wait10","phases":[{"rps":20,"requests":80},{"waitSeconds":10},{"rps":20}]}
 *
 * Listing ids come from the search fixtures, so only the homepage (for the
 * API key) and one listing request are sent before the plan starts. If either
 * is refused, the IP address came to the runner already refused: the
 * experiment writes unusable.json instead of findings and exits with code 1.
 *
 * --out  default .rate-limit/<name>. Writes sends.ndjson (every request:
 *        ms since the first, status), findings.json, summary.md and
 *        exchanges.json.gz (the refused exchange and every probe, bodies included).
 *
 * Each probe sends a listing request with the same key, one with a freshly
 * fetched key, one on a new transport (a new connection, no shared state), a
 * calendar request, a /rooms/<id> page and the homepage.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { LOCALE, ORIGIN, graphqlRequest, htmlRequest, parseApiKey } from '../../../src/implementation/airbnb.ts';
import { header } from '../../../src/classify.ts';
import { safeToday } from '../../../src/dates.ts';
import { calendarVariables } from '../../../src/implementation/products/calendar.ts';
import { listingVariables } from '../../../src/implementation/products/listing.ts';
import { impitTransport } from '../../../src/implementation/transport/impit.ts';
import type { Recording } from '../../../src/testing/index.ts';
import type { Transport, TransportRequest, TransportResponse } from '../../../src/types.ts';
import { type Send, fixtureIds, windowCounts } from './lib.ts';

export type Operation = 'listing' | 'calendar' | 'page';
export type Phase = { rps: number; requests?: number; seconds?: number; operations?: Operation[] } | { waitSeconds: number };
export interface Plan {
  name: string;
  phases: Phase[];
  maxSeconds?: number;
  probes?: number[];
}

export interface Findings {
  name: string;
  plan: Plan;
  /** The pace of a one-phase plan, or null. */
  rps: number | null;
  sent: { requests: number; ms: number };
  refusal: { status: number; safetyNet: string | null; body: string; afterRequests: number; afterMs: number } | null;
  probes: { afterMs: number; sameKey: number; otherOperation: number; roomsPage: number; homepage: number; freshKey: number | null; newTransport: number }[];
  clearedAfterMs: number | null;
}

const CONCURRENCY = 8;

function loadPlan(args: string[]): Plan {
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const inline = flag('--plan');
  if (inline) return JSON.parse(inline) as Plan;
  const file = flag('--plan-file');
  const name = flag('--name');
  if (!file || !name) throw new Error('give --plan <json>, or --plan-file <file> --name <name>');
  const plan = (JSON.parse(readFileSync(file, 'utf8')) as Plan[]).find((p) => p.name === name);
  if (!plan) throw new Error(`no plan ${name} in ${file}`);
  return plan;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export interface Unusable {
  homepage: number;
  apiKey: boolean;
  listing: number | null;
  body: string;
}

/** What an experiment found, or why its IP address could not be used. */
export type ExperimentResult = { findings: Findings; sends: Send[]; unusable: null } | { findings: null; sends: []; unusable: Unusable };

/** Runs one plan from this machine's IP address and writes its outputs to `outDir`. */
export async function runExperiment(plan: Plan, outDir: string): Promise<ExperimentResult> {
  mkdirSync(outDir, { recursive: true });
  const maxMs = (plan.maxSeconds ?? 300) * 1000;
  const probesMs = (plan.probes ?? [15]).map((s) => s * 1000);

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

  const ids = await fixtureIds();
  // An IP address can come to the runner already refused. Check before the plan
  // starts, so the experiment measures only its own requests.
  const home = await send(transport, homepage(), 'before the plan: homepage');
  let key: string | null = null;
  try {
    key = parseApiKey(home.body);
  } catch {
    // Recorded below.
  }
  const preflight = key ? await send(transport, listing(ids[0]!, key), 'before the plan: StaysPdpSections') : null;
  if (!key || preflight?.status !== 200) {
    const unusable: Unusable = { homepage: home.status, apiKey: key !== null, listing: preflight?.status ?? null, body: (preflight ?? home).body.replace(/\s+/g, ' ').slice(0, 300) };
    writeFileSync(join(outDir, 'unusable.json'), `${JSON.stringify({ name: plan.name, plan, unusable }, null, 2)}\n`);
    writeFileSync(join(outDir, 'exchanges.json.gz'), gzipSync(JSON.stringify(exchanges)));
    writeFileSync(join(outDir, 'summary.md'), `### ${plan.name}: the IP address was refused before the plan started\n\n\`${JSON.stringify(unusable)}\`\n`);
    console.log(`${plan.name}: the IP address was refused before the plan started: ${JSON.stringify(unusable)}`);
    return { findings: null, sends: [], unusable };
  }

  // ---------------------------------------------------------------- the plan

  const start = Date.now();
  const sends: Send[] = [];
  let refusal: { at: number; response: TransportResponse; request: TransportRequest } | null = null;
  let next = 0;
  const over = () => refusal !== null || Date.now() - start >= maxMs;
  for (const phase of plan.phases) {
    if (over()) break;
    if ('waitSeconds' in phase) {
      await sleep(Math.min(phase.waitSeconds * 1000, maxMs - (Date.now() - start)));
      continue;
    }
    const phaseStart = Date.now();
    const quota = phase.requests ?? Infinity;
    let started = 0;
    let slotAt = phaseStart;
    const done = () => over() || started >= quota || (phase.seconds !== undefined && Date.now() - phaseStart >= phase.seconds * 1000);
    const worker = async () => {
      for (;;) {
        const at = Math.max(slotAt, Date.now());
        slotAt = at + 1000 / phase.rps;
        await sleep(at - Date.now());
        if (done()) return;
        started++;
        const operations = phase.operations ?? ['listing'];
        const operation = operations[started % operations.length]!;
        const id = ids[next++ % ids.length]!;
        const request = operation === 'calendar' ? calendar(id, key) : operation === 'page' ? htmlRequest(`${ORIGIN}/rooms/${id}`) : listing(id, key);
        const sentAt = Date.now();
        const response = await send(transport, request, null);
        sends.push({ at: sentAt - start, status: response.status, operation });
        if (response.status !== 200 && !refusal) refusal = { at: sentAt, response, request };
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  }
  const sentMs = Date.now() - start;
  sends.sort((a, b) => a.at - b.at);
  const refused = refusal as { at: number; response: TransportResponse; request: TransportRequest } | null;
  if (refused) exchanges.push({ label: 'first refusal', recordedAt: new Date(refused.at).toISOString(), request: refused.request, response: refused.response });

  const onePace = plan.phases.length === 1 && 'rps' in plan.phases[0]! ? plan.phases[0].rps : null;
  const findings: Findings = {
    name: plan.name,
    plan,
    rps: onePace,
    sent: { requests: sends.length, ms: sentMs },
    refusal: refused && {
      status: refused.response.status,
      safetyNet: header(refused.response.headers, 'x-airbnb-safety-net') ?? null,
      body: refused.response.body.slice(0, 300),
      afterRequests: sends.filter((s) => s.at <= refused.at - start).length,
      afterMs: refused.at - start,
    },
    probes: [],
    clearedAfterMs: null,
  };
  console.log(`${plan.name}: ${sends.length} requests in ${(sentMs / 1000).toFixed(0)} s; ${refused ? `refused with HTTP ${refused.response.status} after ${findings.refusal!.afterRequests}` : 'no refusal'}`);

  // ---------------------------------------------------------------- how long the refusal lasts

  if (refused) {
    const id = ids[0]!;
    for (const waitMs of probesMs) {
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
      findings.probes.push(probe);
      console.log(`  ${JSON.stringify(probe)}`);
      if (sameKey.status === 200) {
        findings.clearedAfterMs = waitMs;
        break;
      }
    }
  }

  // ---------------------------------------------------------------- output

  writeFileSync(join(outDir, 'sends.ndjson'), sends.map((s) => JSON.stringify(s)).join('\n') + '\n');
  writeFileSync(join(outDir, 'findings.json'), `${JSON.stringify(findings, null, 2)}\n`);
  writeFileSync(join(outDir, 'exchanges.json.gz'), gzipSync(JSON.stringify(exchanges)));
  const r = findings.refusal;
  const counts = windowCounts(sends, [5, 10, 20, 30, 60, 300]);
  const lastProbe = (probesMs.at(-1) ?? 0) / 1000;
  const summary = [
    `### ${plan.name}: ${r ? `HTTP ${r.status} after ${r.afterRequests} requests` : 'no refusal'}`,
    '',
    `Plan: \`${JSON.stringify(plan.phases)}\`.`,
    r
      ? `Refused after ${r.afterRequests} requests in ${(r.afterMs / 1000).toFixed(1)} s; safety-net header: ${r.safetyNet ?? 'absent'}. ${findings.clearedAfterMs === null ? `Not cleared within ${lastProbe} s.` : `Cleared ${findings.clearedAfterMs / 1000} s after it.`}`
      : `${sends.length} requests in ${(sentMs / 1000).toFixed(0)} s, none refused.`,
    '',
    '| window | most without refusal | at the refusal |',
    '| ---: | ---: | ---: |',
    ...Object.keys(counts.maxAccepted).map((t) => `| ${t} s | ${counts.maxAccepted[t]} | ${counts.atRefusal?.[t] ?? '-'} |`),
    '',
  ];
  writeFileSync(join(outDir, 'summary.md'), summary.join('\n'));
  console.log(summary.join('\n'));
  return { findings, sends, unusable: null };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const plan = loadPlan(args);
  const i = args.indexOf('--out');
  const result = await runExperiment(plan, resolve(i >= 0 ? args[i + 1]! : join('.rate-limit', plan.name)));
  if (result.unusable) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
