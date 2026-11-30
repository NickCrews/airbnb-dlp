/**
 * What a set of experiments says about each window length. A limit "C
 * requests of one operation in any T seconds" must be at least the most any
 * IP address sent in T seconds without a refusal, and explains a refusal that
 * came with about C in the T seconds up to it. Limits vary by a few percent
 * between IP addresses, so read the two side by side: a window explains a set
 * of refusals when their counts cluster just above the most it accepted.
 *
 *   gh run download <run id> -D .rate-limit/<run id>
 *   node research/rate-limit/scripts/analyze.ts .rate-limit/<run id> [more dirs] [--windows 5,10,30,300]
 *
 * Each directory is searched for experiment outputs (experiment.ts): a
 * findings.json with its sends.ndjson, or an unusable.json for an IP address
 * that was refused before its plan started.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Send, WINDOWS_S, type WindowCounts, windowCounts } from './lib.ts';

export interface Experiment extends WindowCounts {
  /** The experiment's directory, which names its run and plan. */
  dir: string;
}

/** Every experiment under the given directories, and how many found their IP address already refused. */
export function loadExperiments(dirs: string[], windowsS: number[] = WINDOWS_S): { experiments: Experiment[]; unusable: number } {
  const experiments: Experiment[] = [];
  let unusable = 0;
  const walk = (dir: string) => {
    if (existsSync(join(dir, 'unusable.json'))) unusable++;
    const sendsPath = join(dir, 'sends.ndjson');
    if (existsSync(join(dir, 'findings.json')) && existsSync(sendsPath)) {
      const sends = readFileSync(sendsPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Send);
      experiments.push({ dir, ...windowCounts(sends, windowsS) });
    }
    for (const name of readdirSync(dir)) if (statSync(join(dir, name)).isDirectory()) walk(join(dir, name));
  };
  for (const dir of dirs) walk(dir);
  return { experiments, unusable };
}

export interface WindowSummary {
  seconds: number;
  /** The most of one operation any IP address sent in this window without a refusal, and which experiment. */
  mostAccepted: { count: number; by: string | null };
  /** Each refusal's count of its operation in this window, lowest first. */
  refusals: { by: string; count: number }[];
}

export function summarize(experiments: Experiment[], seconds: number): WindowSummary {
  let most = { count: 0, by: null as string | null };
  for (const e of experiments) {
    const n = e.maxAccepted[seconds] ?? 0;
    if (n > most.count) most = { count: n, by: e.dir };
  }
  const refusals = experiments
    .flatMap((e) => (e.atRefusal?.[seconds] === undefined ? [] : [{ by: e.dir, count: e.atRefusal[seconds]! }]))
    .sort((a, b) => a.count - b.count);
  return { seconds, mostAccepted: most, refusals };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const w = args.indexOf('--windows');
  const windowsS = w >= 0 ? args[w + 1]!.split(',').map(Number) : WINDOWS_S;
  const dirs = args.filter((a, k) => !a.startsWith('--') && k !== w + 1);
  if (dirs.length === 0) throw new Error('usage: analyze.ts <dir>... [--windows 5,10,30,300]');
  const { experiments, unusable } = loadExperiments(dirs, windowsS);
  console.log(`${experiments.length} experiments, ${experiments.filter((e) => e.atRefusal).length} refused, ${unusable} on IP addresses already refused before they started\n`);
  console.log('| window | most accepted | refused at: lowest, median, highest | refusals within 15% above the most accepted |');
  console.log('| ---: | ---: | --- | --- |');
  for (const t of windowsS) {
    const s = summarize(experiments, t);
    const counts = s.refusals.map((r) => r.count);
    const spread = counts.length ? `${counts[0]}, ${counts[Math.floor(counts.length / 2)]}, ${counts.at(-1)}` : '-';
    const near = s.refusals.filter((r) => r.count >= s.mostAccepted.count * 0.85 && r.count <= s.mostAccepted.count * 1.15);
    console.log(`| ${t} s | ${s.mostAccepted.count} (${s.mostAccepted.by ?? '-'}) | ${spread} | ${near.length} of ${s.refusals.length} |`);
  }
}
