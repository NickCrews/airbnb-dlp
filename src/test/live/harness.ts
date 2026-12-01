/**
 * What the live check's tests share: the library under test, the transport
 * every request goes through, whether Airbnb has blocked the run, and the
 * output directory.
 *
 * Environment:
 * - LIVE_LIB: the library to check. A package directory (with dist/) or a
 *   checkout (with src/). Default: this checkout's src/.
 * - LIVE_OUT: where the run writes its log, recordings, fill rates and
 *   notices. Default: .live-check/out.
 * - LIVE_HISTORY: a directory of earlier runs' outputs, for fill-rate baselines.
 * - LIVE_TRACE: a file the client's trace events are appended to, as NDJSON.
 * - LIVE_TRANSPORT: a module whose default export returns the transport to
 *   use instead of the library's own. For testing the live check offline.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { beforeEach, expect } from 'vitest';
import { header, isChallenge } from '../../classify.ts';
import type { Notice } from '../../../scripts/live-check/results.ts';
import type { Recording } from '../../testing/index.ts';
import type { Calendar, Client, ClientOptions, Outcome, Result, Stay, Transport } from '../../types.ts';

export interface Library {
  createClient(options?: ClientOptions): Client;
  bookableStays(calendar: Calendar, from: string): Iterable<Stay>;
  impitTransport(): Transport;
}

async function loadLibrary(dir: string | undefined): Promise<Library> {
  const url = (path: string) => pathToFileURL(resolve(dir ?? '.', path)).href;
  const [entry, transport] = dir === undefined
    ? await Promise.all([import('../../entry-native.ts'), import('../../implementation/transport/impit.ts')])
    : existsSync(resolve(dir, 'dist/entry-native.js'))
      // impitTransport is not a public export, but the package ships it in dist/, so the check runs the transport users get.
      ? await Promise.all([import(url('dist/entry-native.js')), import(url('dist/implementation/transport/impit.js'))])
      : await Promise.all([import(url('src/entry-native.ts')), import(url('src/implementation/transport/impit.ts'))]);
  const lib: Library = { createClient: entry.createClient, bookableStays: entry.bookableStays, impitTransport: transport.impitTransport };
  if (process.env.LIVE_TRANSPORT) {
    const fake = await import(pathToFileURL(resolve(process.env.LIVE_TRANSPORT)).href);
    lib.impitTransport = fake.default;
  }
  return lib;
}

export const lib = await loadLibrary(process.env.LIVE_LIB);

const out = resolve(process.env.LIVE_OUT ?? '.live-check/out');
let started = false;

/**
 * The output directory, cleared of an earlier run's files on first use.
 * Vitest imports this module to read the tests' tags even in runs that skip
 * them, so nothing is written until a test writes something.
 */
function output(): string {
  if (!started) {
    started = true;
    mkdirSync(out, { recursive: true });
    for (const name of ['log.txt', 'recordings.json.gz', 'fill-rates.json', 'notices']) rmSync(join(out, name), { recursive: true, force: true });
  }
  return out;
}

export function writeOutput(path: string, data: unknown): void {
  const file = join(output(), path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

/** Prints a line and appends it to log.txt, which the filed issue quotes. */
export function log(line = ''): void {
  console.log(line);
  appendFileSync(join(output(), 'log.txt'), `${line}\n`);
}

/** Error text can quote Airbnb's responses, so the log keeps it to one short line; the recordings have the rest. */
export function oneLine(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

let exchanges = 0;
/** Whether the run's first API response was Airbnb's safety net: the IP address was refused before the library sent anything. */
let firstApiResponse: 'safety net' | 'other' | null = null;
/** The call Airbnb blocked, after which nothing more is sent. */
let blockedAt: string | null = null;

/**
 * The library's own transport, logging every exchange (with `failuresOnly`,
 * only those other than a 200) and refusing to send anything once the run is
 * blocked.
 */
export function transport(failuresOnly = false): Transport {
  const inner = lib.impitTransport();
  return async (request, signal) => {
    const what = `${request.method} ${new URL(request.url).pathname}`;
    if (blockedAt) throw new Error(`not sent: the run was blocked at ${blockedAt}`);
    const n = ++exchanges;
    const started = Date.now();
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

const recorded: Recording[] = [];

/** A client at the library's defaults, as callers get it, recording every exchange (with `failuresOnly`, only those other than a 200). */
export function newClient(failuresOnly = false): Client {
  const inner = transport(failuresOnly);
  const recording: Transport = async (request, signal) => {
    const response = await inner(request, signal);
    if (!failuresOnly || response.status !== 200) {
      recorded.push({ recordedAt: new Date().toISOString(), request: { ...request, headers: { ...request.headers } }, response: { ...response, headers: { ...response.headers } } });
    }
    return response;
  };
  const traceFile = process.env.LIVE_TRACE;
  return lib.createClient(traceFile ? { transport: recording, trace: (e) => appendFileSync(traceFile, `${JSON.stringify(e)}\n`) } : { transport: recording });
}

export interface Call<I, T> {
  items: T[];
  outcome: Outcome<I>;
}

/** Runs one call to the end and logs what it did. A block stops the run: nothing is sent after it. */
export async function call<I, T>(name: string, start: () => { all(): Promise<Call<I, T>> }): Promise<Call<I, T>> {
  log(`${name}:`);
  const result = await start().all();
  const { error, incomplete, requests } = result.outcome;
  const ended = error ? `; ended early: ${error.category}: ${oneLine(error.message)}` : '';
  const partial = incomplete.length > 0 ? `; ${incomplete.length} incomplete (${[...new Set(incomplete.map((i) => i.error.category))].join(', ')})` : '';
  log(`${name}: ${result.items.length} items from ${requests} requests${ended}${partial}`);
  if (error?.category === 'Blocked') blockedAt ??= name;
  return result;
}

/**
 * Why a call ended early, or undefined when it ran to the end. Names a runner
 * whose IP address Airbnb refused before the library sent anything, which is
 * not the library's doing.
 */
export function endedEarly(name: string, outcome: Outcome<unknown>): string | undefined {
  const { error } = outcome;
  if (!error) return undefined;
  if (error.category === 'Blocked' && firstApiResponse === 'safety net') {
    return "runner refused: Airbnb's safety net refused this runner's IP address at the run's first API request, before the library could have caused it";
  }
  return error.category === 'Blocked' ? `Airbnb blocked the run at ${name}` : `${name} ended early: ${error.category}`;
}

/** Fails the test if any of the calls ended early. */
export function expectCompleted(...calls: [name: string, outcome: Outcome<unknown>][]): void {
  const reasons = calls.flatMap(([name, outcome]) => endedEarly(name, outcome) ?? []);
  if (reasons.length > 0) expect.fail(reasons.join('; '));
}

/** Skips every later test once Airbnb has blocked the run: their failures would be symptoms of the block. */
export function skipAfterBlock(): void {
  beforeEach(({ skip }) => {
    if (blockedAt) skip(`the run was blocked at ${blockedAt}`);
  });
}

/** The exchanges recorded so far. */
export function recordings(): Recording[] {
  return recorded;
}

/** Writes a notice to notices/<check>.json and logs it. */
export function writeNotice(notice: Notice): void {
  writeOutput(`notices/${notice.check}.json`, notice);
  log(`  NOTICE ${notice.check}: ${notice.message}`);
}

export function saveRecordings(): void {
  if (recorded.length > 0) writeFileSync(join(output(), 'recordings.json.gz'), gzipSync(JSON.stringify(recorded)));
}

/** n items spread evenly through a list, so samples are not all from one corner. */
export function sampleEvenly<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items.slice();
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]!);
}

/** Share of a list that passes a test. */
export function share<T>(items: T[], has: (item: T) => boolean): number {
  return items.filter(has).length / items.length;
}

/** "3 RequestRejected, 1 Timeout": the categories of failed items, for an assertion message. */
export function errorCounts(items: Result<unknown, unknown>[]): string {
  const counts = new Map<string, number>();
  for (const r of items) if (!r.ok) counts.set(r.error.category, (counts.get(r.error.category) ?? 0) + 1);
  return [...counts].map(([c, n]) => `${n} ${c}`).join(', ') || 'none';
}

/** Earlier runs' fill rates: every fill-rates.json under LIVE_HISTORY. */
export function fillRateHistory(): { startedAt: string; rates: Record<string, number | null> }[] {
  const dir = process.env.LIVE_HISTORY;
  if (!dir || !existsSync(dir)) return [];
  const found: { startedAt: string; rates: Record<string, number | null> }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === 'fill-rates.json') found.push(JSON.parse(readFileSync(path, 'utf8')));
    }
  };
  walk(dir);
  return found;
}
