import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type LiveResults, readResults } from '../../../scripts/live-check/results.ts';

const root = new URL('../../..', import.meta.url).pathname;

/** Runs the live check offline, every request answered by a transport from src/test/live/fake-transports.ts. */
function liveCheckWith(fake: string): LiveResults {
  const out = mkdtempSync(join(tmpdir(), 'live-check-'));
  // The outer vitest's own variables would make the inner one think it is a worker.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST')));
  // Node runs the inner vitest whatever runtime runs this one: these tests are of the live check's logic, not of a runtime.
  spawnSync(
    'node',
    ['node_modules/vitest/vitest.mjs', 'run', 'src/test/live/live-check.test.ts', '--tags-filter=network', '--reporter=json', `--outputFile.json=${join(out, 'results.json')}`],
    { cwd: root, env: { ...env, LIVE_TRANSPORT: 'src/test/live/fake-transports.ts', LIVE_FAKE: fake, LIVE_OUT: out }, encoding: 'utf8' },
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
