/**
 * Which window limits the observations allow. For each window length T, a
 * limit "C requests in any T seconds" must be at least the most requests any
 * IP sent in T seconds without a refusal; to explain a refusal, C must be
 * below the requests in the T seconds up to it. This prints both, per window,
 * so a model's windows can be read off: a window explains a refusal where
 * its "most without refusal" is below that refusal's count.
 *
 *   node scripts/rate-limit/analyze.ts [observations.json] [--windows 5,10,30,300]
 *
 * Default: research/rate-limit/observations.json, every window length recorded.
 */
import { readFileSync } from 'node:fs';
import type { Observations } from './record.ts';
import { OBSERVATIONS } from './record.ts';

/** An observation's name with its run, since names repeat across runs. */
export const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;

export interface WindowBound {
  seconds: number;
  /** A limit on this window is at least this. */
  atLeast: number;
  /** The observation that sets atLeast. */
  setBy: string | null;
  /** Each refused observation this window can explain, with the highest limit that still explains it. */
  explains: { name: string; below: number }[];
}

export function bounds(file: Observations, windowsS?: number[]): WindowBound[] {
  const all = Object.keys(file.observations[0]?.maxAccepted ?? {}).map(Number);
  return (windowsS ?? all).map((seconds) => {
    let atLeast = 0;
    let setBy: string | null = null;
    for (const o of file.observations) {
      const n = o.maxAccepted[seconds] ?? 0;
      if (n > atLeast) {
        atLeast = n;
        setBy = label(o);
      }
    }
    const explains = file.observations.flatMap((o) => {
      const n = o.atRefusal?.[seconds];
      return n !== undefined && n > atLeast ? [{ name: label(o), below: n }] : [];
    });
    return { seconds, atLeast, setBy, explains };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const w = args.indexOf('--windows');
  const windowsS = w >= 0 ? args[w + 1]!.split(',').map(Number) : undefined;
  const path = args.find((a, k) => !a.startsWith('--') && k !== w + 1) ?? OBSERVATIONS.pathname;
  const file = JSON.parse(readFileSync(path, 'utf8')) as Observations;
  const refused = file.observations.filter((o) => o.refusal);
  console.log(`${file.observations.length} observations, ${refused.length} refused\n`);
  console.log('| window | limit at least | set by | refusals it can explain (limit below) |');
  console.log('| ---: | ---: | --- | --- |');
  const table = bounds(file, windowsS);
  for (const b of table) {
    console.log(`| ${b.seconds} s | ${b.atLeast} | ${b.setBy ?? '-'} | ${b.explains.map((e) => `${e.name} (${e.below})`).join(', ') || '-'} |`);
  }
  const unexplained = refused.filter((o) => !table.some((b) => b.explains.some((e) => e.name === label(o))));
  console.log(`\n${unexplained.length === 0 ? 'Every refusal is explained by some window.' : `No window explains: ${unexplained.map(label).join(', ')}`}`);
}
