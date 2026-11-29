import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Findings, type RateLimitContract, type SustainedReport, compare } from '../scripts/sustained-load/compare.ts';

const contract = JSON.parse(readFileSync(new URL('../contract/rate-limit.json', import.meta.url), 'utf8')) as RateLimitContract;

const passed: SustainedReport = { passed: true, problems: [], requests: 1092, requestsPerSecond: 3.48, statuses: { 200: 1092 } };
const refusedAt = (rps: number, afterRequests: number, overrides: Partial<NonNullable<Findings['refusal']>> = {}): Findings => ({
  rps,
  sent: { requests: afterRequests, ms: 1000 },
  refusal: { status: 401, safetyNet: 'True', afterRequests, afterMs: 1000, ...overrides },
  probes: [{ afterMs: 15_000, sameKey: 401 }, { afterMs: 600_000, sameKey: 401 }],
  clearedAfterMs: null,
});

describe('rate-limit comparison', () => {
  it('reports nothing when the measurements match the contract', () => {
    expect(compare(contract, [passed], [refusedAt(7, 1270), refusedAt(20, 140)])).toEqual({ failures: [], notices: [] });
  });

  it("fails when a default client's sustained batch fails", () => {
    const failed: SustainedReport = { passed: false, problems: ['listings ended early: Blocked'], requests: 400, requestsPerSecond: 3.4, statuses: { 200: 399, 401: 1 } };
    const { failures } = compare(contract, [failed], []);
    expect(failures).toMatchObject([{ category: 'Blocked', check: 'rateLimit.sustained' }]);
  });

  it('notices a refusal that moved, a pace no longer refused, a new refusal signal, and a refusal that clears early', () => {
    const early = { ...refusedAt(20, 130), clearedAfterMs: 60_000 };
    const { notices } = compare(contract, [passed], [refusedAt(7, 800, { status: 429, safetyNet: null }), early]);
    expect(notices.map((n) => n.check).sort()).toEqual(['rateLimit.lasts', 'rateLimit.pace7', 'rateLimit.refusal']);
    const notRefused: Findings = { rps: 7, sent: { requests: 2100, ms: 300_000 }, refusal: null, probes: [], clearedAfterMs: null };
    expect(compare(contract, [], [notRefused]).notices).toMatchObject([{ check: 'rateLimit.pace7' }]);
  });
});
