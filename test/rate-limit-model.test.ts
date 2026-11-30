/**
 * The rate-limit model (research/rate-limit/model.json) agrees with every
 * recorded observation (research/rate-limit/observations.json) it does not
 * list as unexplained. The live behaviour is checked by
 * test/characterization/; this checks the research is consistent.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WINDOWS_S } from '../research/rate-limit/scripts/lib.ts';
import type { Observations } from '../research/rate-limit/scripts/record.ts';

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const model = read<{ windows: { seconds: number; limit: number; tolerance: number }[]; unexplained: { observation: string }[] }>('../research/rate-limit/model.json');
const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;
const { observations } = read<Observations>('../research/rate-limit/observations.json');

describe('the rate-limit model', () => {
  it('uses window lengths the observations are counted over', () => {
    for (const w of model.windows) expect(WINDOWS_S).toContain(w.seconds);
  });

  it('agrees with every observation it does not list as unexplained: no window exceeded without a refusal, and every refusal explained by a window', () => {
    const unexplained = new Set(model.unexplained.map((u) => u.observation));
    for (const u of unexplained) expect(observations.map(label), `unexplained ${u} is not an observation`).toContain(u);
    for (const o of observations) {
      if (unexplained.has(label(o)) || o.kind === 'unusable') continue;
      for (const w of model.windows) {
        expect(o.maxAccepted[w.seconds], `${o.name} (${o.run}) sent more than ${w.limit} in ${w.seconds} s unrefused`).toBeLessThanOrEqual(w.limit * (1 + w.tolerance));
      }
      if (!o.refusal) continue;
      const explained = model.windows.some((w) => o.atRefusal![w.seconds]! >= w.limit * (1 - w.tolerance));
      expect(explained, `no window explains ${o.name} (${o.run}), refused after ${o.refusal.afterRequests}`).toBe(true);
    }
  });
});
