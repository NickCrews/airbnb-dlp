/**
 * Turns the live check's rate-limit jobs into a live-check report, which the
 * live check's file-issues job files like its own.
 *
 *   node scripts/characterization-report.ts <dir> [--out <dir>] [--strict]
 *
 * <dir> holds one directory per job: a default client's sustained batch
 * (report.json, from scripts/sustained-load.ts) or a characterization case
 * (vitest.json, from test/characterization/ with vitest's JSON reporter).
 * A failed sustained batch is a failure: the library does not handle Airbnb's
 * limit. A failed characterization test is a notice: Airbnb's behaviour moved
 * away from what the code and research/rate-limit/model.json assume.
 *
 * --strict  exit code 1 on any failure or notice; without it, the report alone says so.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Failure, Report } from './live-check/contract.ts';

export interface SustainedReport {
  passed: boolean;
  /** Set when the runner's IP address was refused before the client sent anything. */
  unusable?: Record<string, unknown>;
  problems: string[];
  requests: number;
  requestsPerSecond: number;
  statuses: Record<string, number>;
}

/** The parts of vitest's JSON report this reads. */
export interface VitestReport {
  testResults: { assertionResults: { fullName: string; status: string; failureMessages: string[] }[] }[];
}

const oneLine = (text: string, max = 300) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

export function characterizationReport(sustained: SustainedReport[], cases: Map<string, VitestReport | null>): { failures: Failure[]; notices: Failure[] } {
  const failures: Failure[] = [];
  const notices: Failure[] = [];
  for (const [i, s] of sustained.entries()) {
    if (s.passed) continue;
    if (s.unusable) {
      notices.push({ category: 'Unknown', check: 'rateLimit.runner', message: `run ${i + 1}: the runner's IP address was refused before the client sent anything, so its sustained batch did not run`, detail: JSON.stringify(s.unusable) });
      continue;
    }
    const refused = Object.keys(s.statuses).some((code) => code !== '200');
    failures.push({
      category: refused ? 'Blocked' : 'Unknown',
      check: 'rateLimit.sustained',
      message: `a default client's sustained batch failed (${s.requests} requests at ${s.requestsPerSecond.toFixed(2)}/s)`,
      detail: `run ${i + 1}: ${s.problems.join('; ')}`,
    });
  }
  for (const [name, report] of cases) {
    const check = `characterization.${name}`;
    if (!report) {
      notices.push({ category: 'Unknown', check, message: 'the characterization case did not finish' });
      continue;
    }
    const tests = report.testResults.flatMap((r) => r.assertionResults);
    const failed = tests.filter((t) => t.status === 'failed');
    if (tests.every((t) => t.status !== 'passed') && failed.length === 0) {
      notices.push({ category: 'Unknown', check, message: 'the characterization case ran no tests' });
    } else if (failed.length > 0) {
      notices.push({
        category: 'Blocked',
        check,
        message: `${failed.length} of ${tests.filter((t) => t.status !== 'skipped' && t.status !== 'pending').length} characterization tests failed: ${failed.map((t) => t.fullName).join('; ')}`,
        detail: oneLine(failed.map((t) => t.failureMessages[0] ?? '').join(' | '), 2000),
      });
    }
  }
  return { failures, notices };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) throw new Error('usage: characterization-report.ts <dir> [--out <dir>] [--strict]');
  const outIndex = args.indexOf('--out');
  const outDir = resolve(outIndex >= 0 ? args[outIndex + 1]! : '.rate-limit/report');
  const sustained: SustainedReport[] = [];
  const cases = new Map<string, VitestReport | null>();
  for (const entry of readdirSync(dir)) {
    const report = join(dir, entry, 'report.json');
    const vitest = join(dir, entry, 'vitest.json');
    if (existsSync(report)) sustained.push(JSON.parse(readFileSync(report, 'utf8')) as SustainedReport);
    else cases.set(entry, existsSync(vitest) ? (JSON.parse(readFileSync(vitest, 'utf8')) as VitestReport) : null);
  }
  const { failures, notices } = characterizationReport(sustained, cases);
  const now = new Date().toISOString();
  const report: Report = { startedAt: now, finishedAt: now, small: false, requests: sustained.reduce((n, s) => n + s.requests, 0), passed: failures.length === 0, failures, notices, fillRates: null };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    `rate limit: ${sustained.length} sustained batches, ${cases.size} characterization cases`,
    ...failures.map((f) => `  FAIL [${f.category}] ${f.check}: ${f.message}`),
    ...notices.map((n) => `  NOTICE [${n.category}] ${n.check}: ${n.message}`),
  ];
  writeFileSync(join(outDir, 'log.txt'), `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
  if (args.includes('--strict') && (failures.length > 0 || notices.length > 0)) process.exitCode = 1;
}
