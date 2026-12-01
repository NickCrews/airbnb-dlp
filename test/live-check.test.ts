import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type LiveResults, type VitestJson, firstLine, parseResults, readResults } from '../scripts/live-check/results.ts';

const root = new URL('..', import.meta.url).pathname;

/** Runs the live check offline, every request answered by a transport from test/live-fake-transports.ts. */
function liveCheckWith(fake: string): LiveResults {
  const out = mkdtempSync(join(tmpdir(), 'live-check-'));
  // The outer vitest's own variables would make the inner one think it is a worker.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST')));
  // Node runs the inner vitest whatever runtime runs this one: these tests are of the live check's logic, not of a runtime.
  spawnSync(
    'node',
    ['node_modules/vitest/vitest.mjs', 'run', 'test/live/', '--tags-filter=network', '--reporter=json', `--outputFile.json=${join(out, 'results.json')}`],
    { cwd: root, env: { ...env, LIVE_TRANSPORT: 'test/live-fake-transports.ts', LIVE_FAKE: fake, LIVE_OUT: out }, encoding: 'utf8' },
  );
  return readResults(join(out, 'results.json'));
}

describe('the live check', () => {
  it('reports a runner whose IP address is refused at the first API request as such, not as a block the library caused', () => {
    const results = liveCheckWith('refused-at-first-request');
    expect(results.passed).toBe(false);
    expect(results.failures).toHaveLength(1);
    expect(results.failures[0]!.message).toMatch(/^runner refused: /);
  }, 60_000);

  it('reports a safety net that comes after served API requests as the run blocked, and nothing after it', () => {
    const results = liveCheckWith('blocked-later');
    expect(results.failures).toEqual([{ test: 'search: brewster-county-tx > searches the whole area, in at most 43 requests', message: 'Airbnb blocked the run at search.brewster-county-tx' }]);
  }, 60_000);
});

describe('live-check results', () => {
  const json = (assertionResults: VitestJson['testResults'][number]['assertionResults'], extra: { message?: string } = {}): VitestJson => ({
    success: false,
    startTime: Date.parse('2026-11-27T10:00:00Z'),
    testResults: [{ name: '/repo/test/live/live-check.test.ts', status: 'failed', endTime: Date.parse('2026-11-27T10:03:00Z'), assertionResults, ...extra }],
  });

  it('names failing tests by their describe blocks and title, with the first line of the message', () => {
    const r = parseResults(json([
      { ancestorTitles: ['reviews'], title: 'parses at least 87.5% of them', status: 'failed', failureMessages: ['AssertionError: share parsed; failures: 8 RequestRejected: expected 0 to be greater than or equal to 0.875\n    at test/live/live-check.test.ts:247'] },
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
    expect(r.failures).toEqual([{ test: 'test/live/live-check.test.ts', message: 'Cannot find module dist/entry-native.js' }]);
  });

  it('keeps a message short', () => {
    expect(firstLine(`AssertionError: ${'x'.repeat(400)}`)).toHaveLength(301);
  });
});
