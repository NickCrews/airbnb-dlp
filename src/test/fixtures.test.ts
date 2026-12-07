import { describe, expect, it } from 'vitest';
import { replayFixture } from './fixture-suite.ts';
import { loadFixtureFiles } from './load-fixtures.ts';

const fixtures = await loadFixtureFiles();

describe('fixtures', () => {
  it('exist', () => expect(fixtures.length).toBeGreaterThan(0));
  it.each(fixtures)('$file replays cleanly', async ({ fixture }) => {
    const { problems } = await replayFixture(fixture);
    expect(problems).toEqual([]);
  });
});
