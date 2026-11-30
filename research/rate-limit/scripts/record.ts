/**
 * Adds a run's rate-limit measurements to research/rate-limit/observations.json,
 * the only way that file is written. Download the run's artifacts first:
 *
 *   gh run download <run id> -D .rate-limit/<run id>
 *   node research/rate-limit/scripts/record.ts --run <run id> .rate-limit/<run id> [--into <file>]
 *
 * --into  another observations file to add to, e.g. to analyze a run without recording it.
 *
 * Each directory under the given one is one measurement:
 * - an experiment (findings.json with sends.ndjson, from experiment.ts);
 * - a sustained batch by a default client (report.json with trace.ndjson, from sustained.ts);
 * - an older fixed-pace measurement (findings.json without sends.ndjson), whose
 *   sends are rebuilt at the pace it ran at.
 * A measurement already recorded for the same run and name is replaced.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TraceEvent } from '../../../src/types.ts';
import type { Findings, Plan } from './experiment.ts';
import { type Send, type WindowCounts, fixedPaceSends, windowCounts } from './lib.ts';

export const OBSERVATIONS = new URL('../observations.json', import.meta.url);

export interface Observation extends WindowCounts {
  name: string;
  run: string;
  /** `unusable`: the IP address was refused before the experiment sent anything; it has no counts. */
  kind: 'experiment' | 'client' | 'fixed pace' | 'unusable';
  plan: Plan | null;
  requests: number;
  seconds: number;
  /** The first refusal; body is its first 300 characters, null where the measurement kept none. */
  refusal: { status: number; safetyNet: string | null; body: string | null; afterRequests: number; afterSeconds: number } | null;
  /** What each probe after the refusal got: statuses of a listing request with the same key, a calendar request, a /rooms page, the homepage, a listing request with a freshly fetched key, and one on a new transport. */
  probes: Probe[];
  /** Seconds after the refusal it was seen to clear, or null. */
  clearedAfterSeconds: number | null;
  /** The last probe that still found it refused, in seconds after it. */
  refusedStillAfterSeconds: number | null;
  /** What the counts leave out or assume. */
  note?: string;
}

export interface Probe {
  afterSeconds: number;
  sameKey: number;
  otherOperation: number;
  roomsPage: number;
  homepage: number;
  freshKey: number | null;
  newTransport: number;
}

export interface Observations {
  comment: string;
  observations: Observation[];
}

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;
const ndjson = <T>(path: string) => readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

/** Older findings: diagnose.ts's shape before plans. */
interface OldFindings {
  rps: number;
  sent: { requests: number; ms: number };
  refusal: { status: number; safetyNet: string | null; body?: string; afterRequests: number; afterMs: number } | null;
  probes: { afterMs: number; sameKey: number; otherOperation: number; roomsPage: number; homepage: number; freshKey: number | null; newTransport: number }[];
  clearedAfterMs: number | null;
}

export function fromFindings(f: Findings | OldFindings, sends: Send[] | null, run: string, fallbackName: string): Observation {
  const plan = 'plan' in f ? f.plan : { name: `pace-${f.rps}`, phases: [{ rps: f.rps }] };
  const log = sends ?? fixedPaceSends(f.rps!, f.sent.requests, f.refusal?.afterRequests ?? null);
  const stillRefused = f.probes.filter((p) => p.sameKey !== 200).map((p) => p.afterMs / 1000);
  return {
    name: 'name' in f ? f.name : (plan.name ?? fallbackName),
    run,
    kind: sends ? 'experiment' : 'fixed pace',
    plan,
    requests: f.sent.requests,
    seconds: Math.round(f.sent.ms / 1000),
    refusal: f.refusal && { status: f.refusal.status, safetyNet: f.refusal.safetyNet, body: f.refusal.body ?? null, afterRequests: f.refusal.afterRequests, afterSeconds: Math.round(f.refusal.afterMs / 100) / 10 },
    probes: f.probes.map(({ afterMs, ...statuses }) => ({ afterSeconds: afterMs / 1000, ...statuses })),
    clearedAfterSeconds: f.clearedAfterMs === null ? null : f.clearedAfterMs / 1000,
    refusedStillAfterSeconds: stillRefused.length > 0 ? Math.max(...stillRefused) : null,
    ...(sends ? {} : { note: 'sends rebuilt at the fixed pace; the run\'s 90 or so search requests, sent about 100 s before the first, are left out' }),
    ...windowCounts(log),
  };
}

export function fromTrace(trace: TraceEvent[], run: string, name: string): Observation {
  const responses = new Map<number, number>();
  for (const e of trace) if (e.type === 'response') responses.set(e.request * 100 + e.attempt, e.status);
  const requests = trace.flatMap((e) => (e.type === 'request' ? [e] : []));
  const t0 = requests[0]?.at ?? 0;
  const operation = (url: string) => /\/api\/v3\/([^/]+)/.exec(new URL(url).pathname)?.[1] ?? 'page';
  const sends: Send[] = requests.map((e) => ({ at: e.at - t0, status: responses.get(e.request * 100 + e.attempt) ?? 0, operation: operation(e.url) }));
  const counts = windowCounts(sends);
  const first = sends.find((s) => s.status !== 200);
  return {
    name,
    run,
    kind: 'client',
    plan: null,
    requests: sends.length,
    seconds: Math.round((sends.at(-1)?.at ?? 0) / 1000),
    refusal: first ? { status: first.status, safetyNet: null, body: null, afterRequests: sends.indexOf(first) + 1, afterSeconds: Math.round(first.at / 100) / 10 } : null,
    probes: [],
    clearedAfterSeconds: null,
    refusedStillAfterSeconds: null,
    ...counts,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const k = args.indexOf(name);
    return k >= 0 ? args[k + 1] : undefined;
  };
  const runArg = flag('--run');
  const into = flag('--into');
  const target = into ? new URL(`file://${resolve(into)}`) : OBSERVATIONS;
  const dir = args.find((a, k) => !a.startsWith('--') && !['--run', '--into'].includes(args[k - 1] ?? ''));
  if (!runArg || !dir) throw new Error('usage: record.ts --run <run id or url> <artifacts dir>');
  const repo = process.env.GITHUB_REPOSITORY ?? 'NickCrews/airbnb-dlp';
  const run = /^\d+$/.test(runArg) ? `https://github.com/${repo}/actions/runs/${runArg}` : runArg;
  const file = existsSync(target) ? readJson<Observations>(target.pathname) : { comment: '', observations: [] };
  file.comment = 'Written only by research/rate-limit/scripts/record.ts, from a run\'s artifacts. Each observation is one IP address\'s requests; research/rate-limit/model.json must agree with all of them (test/rate-limit.test.ts).';
  const added: Observation[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const d = join(dir, entry);
    if (existsSync(join(d, 'unusable.json'))) {
      const u = readJson<{ name: string; plan: Plan; unusable: Record<string, unknown> }>(join(d, 'unusable.json'));
      added.push({ name: u.name, run, kind: 'unusable', plan: u.plan, requests: 0, seconds: 0, refusal: null, probes: [], clearedAfterSeconds: null, refusedStillAfterSeconds: null, note: `refused before the plan started: ${JSON.stringify(u.unusable)}`, maxAccepted: {}, atRefusal: null });
    } else if (existsSync(join(d, 'findings.json'))) {
      const sends = existsSync(join(d, 'sends.ndjson')) ? ndjson<Send>(join(d, 'sends.ndjson')) : null;
      added.push(fromFindings(readJson<Findings | OldFindings>(join(d, 'findings.json')), sends, run, entry));
    } else if (existsSync(join(d, 'trace.ndjson'))) {
      added.push(fromTrace(ndjson<TraceEvent>(join(d, 'trace.ndjson')), run, entry));
    }
  }
  const key = (o: Observation) => `${o.run} ${o.name}`;
  const keys = new Set(added.map(key));
  file.observations = [...file.observations.filter((o) => !keys.has(key(o))), ...added];
  writeFileSync(target, `${JSON.stringify(file, null, 1)}\n`);
  for (const o of added) console.log(`${o.name}: ${o.requests} requests, ${o.refusal ? `refused after ${o.refusal.afterRequests}` : 'not refused'}`);
  console.log(`${added.length} recorded; ${file.observations.length} in ${target.pathname}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
