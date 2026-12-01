/**
 * Reads a live-check run's results (vitest's JSON report, results.json in the
 * run's output directory) into what the issue filer, the benchmark, the drill
 * and the release notes need.
 *
 * `node scripts/live-check/results.ts <results.json>` prints a Markdown summary.
 */
import { readFileSync } from 'node:fs';

export interface LiveFailure {
  /** The test's describe blocks and name, joined with " > ". */
  test: string;
  /** The first line of the assertion message, written by the live check. */
  message: string;
}

/**
 * A finding that does not fail the run: the library still works, but
 * something needs triage. The live check writes each to notices/<check>.json.
 */
export interface Notice {
  check: string;
  /** Names and counts, safe to publish in an issue. */
  message: string;
  /** The values themselves, which hosts wrote: kept in the run's output, never in an issue. */
  detail?: string;
}

export interface LiveResults {
  passed: boolean;
  startedAt: string;
  finishedAt: string;
  /** Tests that ran, failed or not; skipped ones are left out. */
  tests: number;
  failures: LiveFailure[];
}

/** The parts of vitest's JSON report the live check reads. */
export interface VitestJson {
  success: boolean;
  startTime: number;
  testResults: {
    name: string;
    status: string;
    message?: string;
    endTime?: number;
    assertionResults: { ancestorTitles: string[]; title: string; status: string; failureMessages?: string[] | null }[];
  }[];
}

/** The first line of an error, without its class name, short enough for an issue. */
export function firstLine(text: string, max = 300): string {
  const line = (text.split('\n').find((l) => l.trim() !== '') ?? '').trim().replace(/^(AssertionError|Error): /, '');
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

export function parseResults(json: VitestJson): LiveResults {
  const failures: LiveFailure[] = [];
  let tests = 0;
  for (const file of json.testResults) {
    // An error outside any test, such as a failed import, fails the whole file.
    if (file.status === 'failed' && file.message) failures.push({ test: file.name.replace(/^.*?(src\/test\/)/, '$1'), message: firstLine(file.message) });
    for (const t of file.assertionResults) {
      if (t.status === 'passed' || t.status === 'failed') tests++;
      if (t.status === 'failed') failures.push({ test: [...t.ancestorTitles, t.title].join(' > '), message: firstLine(t.failureMessages?.[0] ?? '') });
    }
  }
  const finished = Math.max(json.startTime, ...json.testResults.map((f) => f.endTime ?? 0));
  return {
    passed: json.success && failures.length === 0,
    startedAt: new Date(json.startTime).toISOString(),
    finishedAt: new Date(finished).toISOString(),
    tests,
    failures,
  };
}

export function readResults(path: string): LiveResults {
  return parseResults(JSON.parse(readFileSync(path, 'utf8')) as VitestJson);
}

export function summary(r: LiveResults): string {
  return [
    `${r.passed ? 'Passed' : 'Failed'}: ${r.tests} tests, ${r.failures.length} failed.`,
    ...r.failures.map((f) => `- \`${f.test}\`: ${f.message.replaceAll('`', "'")}`),
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = process.argv[2];
  if (!path) throw new Error('usage: results.ts <results.json>');
  console.log(summary(readResults(path)));
}
