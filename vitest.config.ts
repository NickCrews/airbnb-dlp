import type { ViteUserConfig } from 'vitest/config';

export default {
  // Fixtures are imported as data URLs (src/test/load-fixtures.ts), so the fixture suite needs no file system.
  assetsInclude: ['**/*.json.gz'],
  test: {
    /**
     * Properties of a test that decide which runs include it. A run chooses
     * with --tags-filter: `pnpm test` runs what needs no network, and the live
     * check runs `network`, with or without `slow`.
     */
    tags: [
      { name: 'network', description: 'Sends requests to airbnb.com.', timeout: 10 * 60_000, retry: 0 },
      { name: 'slow', description: 'Takes more than 5 minutes.', timeout: 30 * 60_000, priority: 1 },
    ],
    tagsFilter: ['!network'],
    outputFile: { json: '.live-check/out/results.json' },
  },
} satisfies ViteUserConfig;
