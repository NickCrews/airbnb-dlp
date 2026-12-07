import { playwright } from '@vitest/browser-playwright';
import type { ViteUserConfig } from 'vitest/config';

/**
 * Two projects say where tests run: `node` runs every test file, and
 * `browser` runs the fixture suite again in headless Chromium. Tags say what
 * a test does, and a run chooses with --tags-filter. `pnpm test` runs the
 * `node` project without `network`; `pnpm test:run` runs everything, narrowed
 * by any --project or --tags-filter given to it.
 */
export default {
  // Fixtures are imported as data URLs (src/test/load-fixtures.ts), so the fixture suite needs no file system.
  assetsInclude: ['**/*.json.gz'],
  test: {
    tags: [
      { name: 'network', description: 'Sends requests to airbnb.com.', timeout: 10 * 60_000, retry: 0 },
      { name: 'heavy', description: 'Sends about 1,100 requests, near the volume at which Airbnb refuses an IP address that goes too fast.', timeout: 30 * 60_000, priority: 1 },
    ],
    // A bare `vitest`, as an editor runs it, sends nothing to airbnb.com.
    tagsFilter: ['!network'],
    reporters: ['default', 'json'],
    outputFile: { json: '.live-check/out/results.json' },
    projects: [
      { extends: true, test: { name: 'node' } },
      {
        extends: true,
        test: {
          name: 'browser',
          include: ['src/test/fixtures.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : {}),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
} satisfies ViteUserConfig;
