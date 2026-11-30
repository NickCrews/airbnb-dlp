import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Findings, type RateLimitModel, type SustainedReport, compare } from '../research/rate-limit/scripts/compare.ts';
import { fixedPaceSends, windowCounts } from '../research/rate-limit/scripts/lib.ts';

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const model = read<RateLimitModel>('../research/rate-limit/model.json');

describe('window counts', () => {
  it('counts the most accepted requests in a window, and the requests up to the first refusal', () => {
    const counts = windowCounts(fixedPaceSends(10, 216, 216), [5, 10, 30]);
    expect(counts.maxAccepted).toEqual({ 5: 50, 10: 100, 30: 215 });
    expect(counts.atRefusal).toEqual({ 5: 50, 10: 100, 30: 216 });
    expect(windowCounts(fixedPaceSends(2, 10, null), [5]).atRefusal).toBeNull();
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
    const scope = refusedAt(20, 130);
    scope.probes = [{ afterMs: 15_000, sameKey: 401, otherOperation: 200, roomsPage: 200, homepage: 200, freshKey: 401, newTransport: 401 }, { afterMs: 600_000, sameKey: 401 }];
    expect(compare(model, [], [refusedAt(7, 1270), scope]).notices).toMatchObject([{ check: 'rateLimit.scope', message: expect.stringContaining('otherOperation answered 200') }]);
    const notRefused: Findings = { rps: 7, sent: { requests: 2100, ms: 300_000 }, refusal: null, probes: [], clearedAfterMs: null };
    expect(compare(model, [], [notRefused]).notices).toMatchObject([{ check: 'rateLimit.pace7' }]);
  });
});
