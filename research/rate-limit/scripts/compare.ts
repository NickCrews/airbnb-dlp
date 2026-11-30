/**
 * Compares the live check's rate-limit measurements with
 * research/rate-limit/model.json and writes them as a live-check report, which
 * the live check's file-issues job files like its own.
 *
 *   node research/rate-limit/scripts/compare.ts <dir> [--out <dir>] [--strict]
 *
 * --strict        exit code 1 on any failure or notice; without it, the report alone says so.
 * --expect-paces  a notice when a pace the model expects has no measurement.
 *
 * <dir> holds one directory per measurement: a sustained batch (report.json,
 * from sustained.ts) or an experiment (findings.json, from experiment.ts).
 * The report's failures say the default client did not finish a sustained
 * batch; its notices say Airbnb's refusal has moved away from the model, which
 * may need new measurements and pacing constants.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Failure, Report } from '../../../scripts/live-check/contract.ts';

export interface RateLimitModel {
  refusal: { status: number; header: string };
  characterization: {
    paces: { requestsPerSecond: number; refusedAfter: number; tolerance: number }[];
    lastsAtLeastSeconds: number;
  };
}

export interface SustainedReport {
  passed: boolean;
  problems: string[];
  requests: number;
  requestsPerSecond: number;
  statuses: Record<string, number>;
}

/** The parts of an experiment's findings the comparison reads. */
export interface Findings {
  rps: number | null;
  sent: { requests: number; ms: number };
  refusal: { status: number; safetyNet: string | null; afterRequests: number; afterMs: number } | null;
  probes: { afterMs: number; sameKey: number; otherOperation?: number; roomsPage?: number; homepage?: number; freshKey?: number | null; newTransport?: number }[];
  clearedAfterMs: number | null;
}

export function compare(model: RateLimitModel, sustained: SustainedReport[], findings: Findings[]): { failures: Failure[]; notices: Failure[] } {
  const failures: Failure[] = [];
  const notices: Failure[] = [];
  for (const [i, s] of sustained.entries()) {
    if (s.passed) continue;
    const refused = Object.keys(s.statuses).some((code) => code !== '200');
    failures.push({
      category: refused ? 'Blocked' : 'Unknown',
      check: 'rateLimit.sustained',
      message: `a default client's sustained batch failed (${s.requests} requests at ${s.requestsPerSecond.toFixed(2)}/s)`,
      detail: `run ${i + 1}: ${s.problems.join('; ')}`,
    });
  }
  const [headerName, headerValue] = model.refusal.header.split(':').map((p) => p.trim());
  for (const f of findings) {
    const expected = model.characterization.paces.find((p) => p.requestsPerSecond === f.rps);
    if (!expected) continue;
    const check = `rateLimit.pace${f.rps}`;
    if (!f.refusal) {
      notices.push({ category: 'Unknown', check, message: `${f.sent.requests} requests at ${f.rps}/s were not refused; the model expects a refusal after ${expected.refusedAfter}` });
      continue;
    }
    const low = expected.refusedAfter * (1 - expected.tolerance);
    const high = expected.refusedAfter * (1 + expected.tolerance);
    if (f.refusal.afterRequests < low || f.refusal.afterRequests > high) {
      notices.push({
        category: 'Blocked',
        check,
        message: `refused after ${f.refusal.afterRequests} requests at ${f.rps}/s; the model expects ${expected.refusedAfter} (${Math.round(low)} to ${Math.round(high)})`,
      });
    }
    if (f.refusal.status !== model.refusal.status || (headerName && f.refusal.safetyNet !== headerValue)) {
      notices.push({
        category: 'Blocked',
        check: 'rateLimit.refusal',
        message: `the refusal at ${f.rps}/s was HTTP ${f.refusal.status} with ${headerName ?? 'no header'}: ${f.refusal.safetyNet ?? 'absent'}; the model expects HTTP ${model.refusal.status} with ${model.refusal.header}`,
      });
    }
    // What test/airbnb-safety-net.characterization.test.ts records the refusal as covering, and not covering.
    const covers = { otherOperation: 401, freshKey: 401, newTransport: 401, roomsPage: 200, homepage: 200 } as const;
    for (const p of f.probes.filter((p) => p.sameKey === 401)) {
      const differ = (Object.keys(covers) as (keyof typeof covers)[]).filter((k) => p[k] !== undefined && p[k] !== null && p[k] !== covers[k]);
      if (differ.length > 0) {
        notices.push({
          category: 'Blocked',
          check: 'rateLimit.scope',
          message: `${p.afterMs / 1000} s after the refusal at ${f.rps}/s: ${differ.map((k) => `${k} answered ${p[k]}, not ${covers[k]}`).join('; ')}`,
        });
        break;
      }
    }
    const lastProbe = f.probes.at(-1)?.afterMs ?? 0;
    const minMs = model.characterization.lastsAtLeastSeconds * 1000;
    if (f.clearedAfterMs !== null && f.clearedAfterMs < minMs) {
      notices.push({ category: 'Blocked', check: 'rateLimit.lasts', message: `the refusal at ${f.rps}/s cleared ${f.clearedAfterMs / 1000} s after it; the model expects at least ${minMs / 1000} s` });
    } else if (f.clearedAfterMs === null && lastProbe < minMs) {
      notices.push({ category: 'Unknown', check: 'rateLimit.lasts', message: `the refusal at ${f.rps}/s was probed only to ${lastProbe / 1000} s` });
    }
  }
  return { failures, notices };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) throw new Error('usage: compare.ts <dir> [--out <dir>]');
  const outIndex = args.indexOf('--out');
  const outDir = resolve(outIndex >= 0 ? args[outIndex + 1]! : '.rate-limit/compare');
  const model = JSON.parse(readFileSync(new URL('../model.json', import.meta.url), 'utf8')) as RateLimitModel;
  const sustained: SustainedReport[] = [];
  const findings: Findings[] = [];
  for (const entry of readdirSync(dir)) {
    const report = join(dir, entry, 'report.json');
    const found = join(dir, entry, 'findings.json');
    if (existsSync(report)) sustained.push(JSON.parse(readFileSync(report, 'utf8')) as SustainedReport);
    if (existsSync(found)) findings.push(JSON.parse(readFileSync(found, 'utf8')) as Findings);
  }
  const { failures, notices } = compare(model, sustained, findings);
  const expected = model.characterization.paces.length;
  if (args.includes('--expect-paces') && findings.length < expected) notices.push({ category: 'Unknown', check: 'rateLimit.measured', message: `${findings.length} of ${expected} fixed-pace measurements finished` });
  const now = new Date().toISOString();
  const requests = sustained.reduce((n, s) => n + s.requests, 0) + findings.reduce((n, f) => n + f.sent.requests, 0);
  const report: Report = { startedAt: now, finishedAt: now, small: false, requests, passed: failures.length === 0, failures, notices, fillRates: null };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    `rate limit: ${sustained.length} sustained runs, ${findings.length} fixed-pace measurements`,
    ...findings.map((f) => `  ${f.rps}/s: ${f.refusal ? `refused with HTTP ${f.refusal.status} after ${f.refusal.afterRequests} requests` : `${f.sent.requests} requests, not refused`}`),
    ...failures.map((f) => `  FAIL [${f.category}] ${f.check}: ${f.message}`),
    ...notices.map((n) => `  NOTICE [${n.category}] ${n.check}: ${n.message}`),
  ];
  writeFileSync(join(outDir, 'log.txt'), `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
  if (args.includes('--strict') && (failures.length > 0 || notices.length > 0)) process.exitCode = 1;
}
