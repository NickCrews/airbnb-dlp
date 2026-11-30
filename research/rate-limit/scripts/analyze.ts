/**
 * What the observations say about each window length. A limit "C requests of
 * one operation in any T seconds" must be at least the most any IP sent in T
 * seconds without a refusal, and explains a refusal that came with about C in
 * the T seconds up to it. Airbnb's limits vary by a few percent between IP
 * addresses, so read the two side by side: a window explains a set of
 * refusals when their counts cluster just above the most it accepted.
 *
 *   node research/rate-limit/scripts/analyze.ts [observations.json] [--windows 5,10,30,300]
 *
 * Default: research/rate-limit/observations.json, every window length recorded.
 */
import { readFileSync } from 'node:fs';
import type { Observation, Observations } from './record.ts';
import { OBSERVATIONS } from './record.ts';

/** An observation's name with its run, since names repeat across runs. */
export const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;

export interface WindowSummary {
  seconds: number;
  /** The most of one operation any IP sent in this window without a refusal, and which observation. */
  mostAccepted: { count: number; by: string | null };
  /** Each refusal's count of its operation in this window, lowest first. */
  refusals: { by: string; count: number }[];
}

export function summarize(observations: Observation[], seconds: number): WindowSummary {
  let most = { count: 0, by: null as string | null };
  for (const o of observations) {
    const n = o.maxAccepted[seconds] ?? 0;
    if (n > most.count) most = { count: n, by: label(o) };
  }
  const refusals = observations
    .flatMap((o) => (o.atRefusal?.[seconds] === undefined ? [] : [{ by: label(o), count: o.atRefusal[seconds]! }]))
    .sort((a, b) => a.count - b.count);
  return { seconds, mostAccepted: most, refusals };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const w = args.indexOf('--windows');
  const path = args.find((a, k) => !a.startsWith('--') && k !== w + 1) ?? OBSERVATIONS.pathname;
  const { observations } = JSON.parse(readFileSync(path, 'utf8')) as Observations;
  const recorded = Object.keys(observations.find((o) => o.kind !== 'unusable')?.maxAccepted ?? {}).map(Number);
  const windowsS = w >= 0 ? args[w + 1]!.split(',').map(Number).filter((t) => recorded.includes(t)) : recorded;
  const unusable = observations.filter((o) => o.kind === 'unusable').length;
  console.log(`${observations.length} observations, ${observations.filter((o) => o.refusal).length} refused, ${unusable} on IP addresses already refused before they started\n`);
  console.log('| window | most accepted | refused at: lowest, median, highest | refusals within 15% above the most accepted |');
  console.log('| ---: | ---: | --- | --- |');
  for (const t of windowsS) {
    const s = summarize(observations, t);
    const counts = s.refusals.map((r) => r.count);
    const spread = counts.length ? `${counts[0]}, ${counts[Math.floor(counts.length / 2)]}, ${counts.at(-1)}` : '-';
    const near = s.refusals.filter((r) => r.count >= s.mostAccepted.count * 0.85 && r.count <= s.mostAccepted.count * 1.15);
    console.log(`| ${t} s | ${s.mostAccepted.count} (${s.mostAccepted.by ?? '-'}) | ${spread} | ${near.length} of ${s.refusals.length} |`);
  }
}
