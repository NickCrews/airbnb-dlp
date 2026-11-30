/**
 * How Airbnb counts an IP address's requests before its safety net refuses
 * it, as recorded in research/rate-limit/observations.json and modelled in
 * research/rate-limit/model.json. The client's pace (src/scheduler.ts) rests on
 * these: test/refusal.test.ts checks it against the model's windows.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WINDOWS_S } from '../research/rate-limit/scripts/lib.ts';
import type { Observations } from '../research/rate-limit/scripts/record.ts';

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const model = read<{ windows: { seconds: number; limit: number; tolerance: number }[]; unexplained: { observation: string }[] }>('../research/rate-limit/model.json');
const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;
const { observations } = read<Observations>('../research/rate-limit/observations.json');
const shortWindow = model.windows.reduce((a, b) => (a.seconds < b.seconds ? a : b));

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

describe('counting per operation', () => {
  it('lets two operations together past the short window that refuses one alone', () => {
    const mixed = observations.filter((o) => o.plan?.phases.some((p) => 'operations' in p && (p.operations?.length ?? 0) > 1));
    expect(mixed.length).toBeGreaterThanOrEqual(1);
    for (const o of mixed) {
      // Every refusal of one operation came within the short window's limit; together the two went well past it.
      const highest = shortWindow.limit * (1 + shortWindow.tolerance);
      expect(o.refusal?.afterRequests ?? o.requests, label(o)).toBeGreaterThan(2 * highest);
      expect(o.maxAccepted[shortWindow.seconds]!, label(o)).toBeLessThanOrEqual(highest);
    }
  });

  it('refuses one operation alone, listing or calendar, within the short window', () => {
    for (const operation of ['listing', 'calendar']) {
      const alone = observations.filter((o) => o.refusal && o.plan?.phases.length === 1 && 'rps' in o.plan.phases[0]! && o.plan.phases[0].rps >= 11 && ((o.plan.phases[0] as { operations?: string[] }).operations ?? ['listing']).join() === operation);
      expect(alone.length, operation).toBeGreaterThanOrEqual(1);
      for (const o of alone) expect(o.atRefusal![shortWindow.seconds]!, label(o)).toBeGreaterThanOrEqual(shortWindow.limit * (1 - shortWindow.tolerance));
    }
  });
});
