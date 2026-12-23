import { describe, expect, it } from 'vitest';
import { type VitestJson, firstLine, parseResults } from '../scripts/live-check/results.ts';

describe('live-check results', () => {
  const json = (assertionResults: VitestJson['testResults'][number]['assertionResults'], extra: { message?: string } = {}): VitestJson => ({
    success: false,
    startTime: Date.parse('2026-11-27T10:00:00Z'),
    testResults: [{ name: '/repo/src/test/live/live-check.test.ts', status: 'failed', endTime: Date.parse('2026-11-27T10:03:00Z'), assertionResults, ...extra }],
  });

  it('names failing tests by their describe blocks and title, with the first line of the message', () => {
    const r = parseResults(json([
      { ancestorTitles: ['reviews'], title: 'parses at least 87.5% of them', status: 'failed', failureMessages: ['AssertionError: share parsed; failures: 8 RequestRejected: expected 0 to be greater than or equal to 0.875\n    at src/test/live/live-check.test.ts:247'] },
      { ancestorTitles: ['reviews'], title: 'dates no review in the future', status: 'passed' },
      { ancestorTitles: ['sustained load'], title: 'runs at 3 requests a second or faster', status: 'skipped' },
    ]));
    expect(r).toEqual({
      passed: false,
      startedAt: '2026-11-27T10:00:00.000Z',
      finishedAt: '2026-11-27T10:03:00.000Z',
      tests: 2,
      failures: [{ test: 'reviews > parses at least 87.5% of them', message: 'share parsed; failures: 8 RequestRejected: expected 0 to be greater than or equal to 0.875' }],
    });
  });

  it('reports an error outside any test as a failure of its file', () => {
    const r = parseResults(json([], { message: 'Error: Cannot find module dist/entry-native.js\n    at import' }));
    expect(r.failures).toEqual([{ test: 'src/test/live/live-check.test.ts', message: 'Cannot find module dist/entry-native.js' }]);
  });

  it('keeps a message short', () => {
    expect(firstLine(`AssertionError: ${'x'.repeat(400)}`)).toHaveLength(301);
  });
});
