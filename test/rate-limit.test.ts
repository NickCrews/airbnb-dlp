import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Findings, type RateLimitModel, type SustainedReport, compare } from '../research/rate-limit/scripts/compare.ts';
import { WINDOWS_S, fixedPaceSends, windowCounts } from '../research/rate-limit/scripts/lib.ts';
import type { Observations } from '../research/rate-limit/scripts/record.ts';

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const model = read<RateLimitModel & { windows: { seconds: number; limit: number; tolerance: number }[]; unexplained: { observation: string }[] }>('../research/rate-limit/model.json');
const label = (o: { name: string; run: string }) => `${o.name}@${o.run.split('/').pop()}`;
const { observations } = read<Observations>('../research/rate-limit/observations.json');

describe('window counts', () => {
  it('counts the most accepted requests in a window, and the requests up to the first refusal', () => {
    const counts = windowCounts(fixedPaceSends(10, 216, 216), [5, 10, 30]);
    expect(counts.maxAccepted).toEqual({ 5: 50, 10: 100, 30: 215 });
    expect(counts.atRefusal).toEqual({ 5: 50, 10: 100, 30: 216 });
    expect(windowCounts(fixedPaceSends(2, 10, null), [5]).atRefusal).toBeNull();
  });
});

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

const passed: SustainedReport = { passed: true, problems: [], requests: 1092, requestsPerSecond: 3.48, statuses: { 200: 1092 } };
const refusedAt = (rps: number, afterRequests: number, overrides: Partial<NonNullable<Findings['refusal']>> = {}): Findings => ({
  rps,
  sent: { requests: afterRequests, ms: 1000 },
  refusal: { status: 401, safetyNet: 'True', afterRequests, afterMs: 1000, ...overrides },
  probes: [{ afterMs: 15_000, sameKey: 401 }, { afterMs: 600_000, sameKey: 401 }],
  clearedAfterMs: null,
});

describe('rate-limit comparison', () => {
  it('reports nothing when the measurements match the model', () => {
    expect(compare(model, [passed], [refusedAt(7, 1270), refusedAt(20, 140)])).toEqual({ failures: [], notices: [] });
  });

  it("fails when a default client's sustained batch fails", () => {
    const failed: SustainedReport = { passed: false, problems: ['listings ended early: Blocked'], requests: 400, requestsPerSecond: 3.4, statuses: { 200: 399, 401: 1 } };
    expect(compare(model, [failed], []).failures).toMatchObject([{ category: 'Blocked', check: 'rateLimit.sustained' }]);
  });

  it('notices a refusal that moved, a pace no longer refused, a new refusal signal, and a refusal that clears early', () => {
    const early = { ...refusedAt(20, 130), clearedAfterMs: 60_000 };
    const { notices } = compare(model, [passed], [refusedAt(7, 800, { status: 429, safetyNet: null }), early]);
    expect(notices.map((n) => n.check).sort()).toEqual(['rateLimit.lasts', 'rateLimit.pace7', 'rateLimit.refusal']);
    const notRefused: Findings = { rps: 7, sent: { requests: 2100, ms: 300_000 }, refusal: null, probes: [], clearedAfterMs: null };
    expect(compare(model, [], [notRefused]).notices).toMatchObject([{ check: 'rateLimit.pace7' }]);
  });
});
