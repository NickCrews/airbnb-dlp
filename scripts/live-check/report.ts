import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorCategory } from '../../src/errors.ts';

export interface Failure {
  category: ErrorCategory;
  check: string;
  /** Written by the live check: names and counts, safe to publish. */
  message: string;
  /** Error text, which may quote Airbnb's responses. Kept in the report artifact, never in issues. */
  detail?: string;
}

/** Field name to share of sampled listings with a value, overall and per area. */
export type FillRates = Record<string, number>;

export interface Report {
  startedAt: string;
  finishedAt: string;
  small: boolean;
  requests: number;
  passed: boolean;
  failures: Failure[];
  /**
   * Findings that do not fail the run: the library still works, but something
   * needs triage, and may need a decision only the maintainer can make, such
   * as a contract change. Each is filed as its own issue for the repair agent,
   * apart from the failure issue.
   */
  notices: Failure[];
  fillRates: FillRates | null;
}

/** Every report.json under a directory, oldest first. */
export function loadHistory(dir: string | undefined): Report[] {
  if (!dir || !existsSync(dir)) return [];
  const reports: Report[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === 'report.json') reports.push(JSON.parse(readFileSync(path, 'utf8')));
    }
  };
  walk(dir);
  return reports.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** n items spread evenly through a list, so samples are not all from one corner. */
export function sampleEvenly<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items.slice();
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]!);
}
