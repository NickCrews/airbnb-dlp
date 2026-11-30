import { describe, expect, it } from 'vitest';
import { type SustainedReport, type VitestReport, characterizationReport } from '../scripts/characterization-report.ts';
import { fixedPaceSends, windowCounts } from '../research/rate-limit/scripts/lib.ts';


describe('window counts', () => {
  it('counts the most accepted requests in a window, and the requests up to the first refusal', () => {
    const counts = windowCounts(fixedPaceSends(10, 216, 216), [5, 10, 30]);
    expect(counts.maxAccepted).toEqual({ 5: 50, 10: 100, 30: 215 });
    expect(counts.atRefusal).toEqual({ 5: 50, 10: 100, 30: 216 });
    expect(windowCounts(fixedPaceSends(2, 10, null), [5]).atRefusal).toBeNull();
  });
});

const passed: SustainedReport = { passed: true, problems: [], requests: 1092, requestsPerSecond: 3.48, statuses: { 200: 1092 } };
const vitest = (...tests: [string, string][]): VitestReport => ({
  testResults: [{ assertionResults: tests.map(([fullName, status]) => ({ fullName, status, failureMessages: status === 'failed' ? [`AssertionError: ${fullName}`] : [] })) }],
});

describe('the characterization report', () => {
  it('reports nothing when every batch and case passed', () => {
    expect(characterizationReport([passed], new Map([['safety-net', vitest(['refuses a burst', 'passed'])]]))).toEqual({ failures: [], notices: [] });
  });

  it("fails when a default client's sustained batch fails", () => {
    const failed: SustainedReport = { passed: false, problems: ['listings ended early: Blocked'], requests: 400, requestsPerSecond: 3.4, statuses: { 200: 399, 401: 1 } };
    expect(characterizationReport([failed], new Map()).failures).toMatchObject([{ category: 'Blocked', check: 'rateLimit.sustained' }]);
  });

  it("files a runner whose IP address came already refused as a notice, not as the client's failure", () => {
    const unusable: SustainedReport = { passed: false, unusable: { homepage: 200, listing: 401 }, problems: [], requests: 0, requestsPerSecond: 0, statuses: {} };
    expect(characterizationReport([unusable], new Map())).toMatchObject({ failures: [], notices: [{ check: 'rateLimit.runner' }] });
  });

  it('files a notice for each case with a failed test, one that did not finish, and one that ran nothing', () => {
    const { failures, notices } = characterizationReport(
      [passed],
      new Map<string, VitestReport | null>([
        ['safety-net', vitest(['refuses a burst', 'passed'], ['still serves HTML pages', 'failed'])],
        ['long-window', null],
        ['short-window', vitest(['refuses at 20 a second', 'skipped'])],
      ]),
    );
    expect(failures).toEqual([]);
    expect(notices).toMatchObject([
      { check: 'characterization.safety-net', message: expect.stringContaining('1 of 2 characterization tests failed: still serves HTML pages') },
      { check: 'characterization.long-window', message: 'the characterization case did not finish' },
      { check: 'characterization.short-window', message: 'the characterization case ran no tests' },
    ]);
  });
});
