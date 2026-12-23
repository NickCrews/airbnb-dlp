/**
 * Writes the top of a release's notes from the live-check runs of the packed
 * tarball: when it was checked against airbnb.com, on which runtimes, and the
 * fill rates. GitHub appends the list of merged pull requests.
 *
 * `node scripts/release/notes.ts <runs dir>`, where the directory holds each
 * runtime's output as `live-check-report-<runtime>/`, as
 * `actions/download-artifact` lays them out.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type LiveResults, readResults } from '../live-check/results.ts';

export interface RuntimeRun {
  results: LiveResults;
  /** Field name to fill rate; null where too few listings counted. */
  fillRates: Record<string, number | null> | null;
}

export function releaseNotes(runs: Record<string, RuntimeRun>): string {
  const runtimes = Object.keys(runs).sort();
  const lines: string[] = [];
  const passed = runtimes.filter((r) => runs[r]!.results.passed);
  const finished = runtimes.map((r) => runs[r]!.results.finishedAt).sort().at(-1);
  lines.push(`This package was checked against airbnb.com on ${passed.join(', ')} before it was published (finished ${finished}).`);
  const rates = runs['node']?.fillRates ?? runs[runtimes[0]!]?.fillRates;
  if (rates) {
    const rows = Object.entries(rates)
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
      .sort(([a], [b]) => a.localeCompare(b));
    if (rows.length > 0) {
      lines.push('', '| Field | Fill rate |', '|---|---|');
      for (const [field, rate] of rows) lines.push(`| ${field} | ${(rate * 100).toFixed(0)}% |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function loadRuns(dir: string): Record<string, RuntimeRun> {
  const runs: Record<string, RuntimeRun> = {};
  for (const name of readdirSync(dir)) {
    const runtime = /^live-check-report-(.+)$/.exec(name)?.[1];
    const results = join(dir, name, 'results.json');
    if (!runtime || !existsSync(results)) continue;
    const fillRates = join(dir, name, 'fill-rates.json');
    runs[runtime] = {
      results: readResults(results),
      fillRates: existsSync(fillRates) ? (JSON.parse(readFileSync(fillRates, 'utf8')) as { rates: Record<string, number | null> }).rates : null,
    };
  }
  return runs;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node scripts/release/notes.ts <runs dir>');
  process.stdout.write(releaseNotes(loadRuns(dir)));
}
