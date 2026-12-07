/**
 * Runs the fixture suite in headless Chromium: `pnpm test:browser`. The
 * library ships a browser entry point, and this checks it there.
 */
import { playwright } from '@vitest/browser-playwright';
import type { ViteUserConfig } from 'vitest/config';
import base from './vitest.config.ts';

export default {
  ...base,
  test: {
    ...base.test,
    include: ['src/test/fixtures.test.ts'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(process.env.CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH } } : {}),
      instances: [{ browser: 'chromium' }],
    },
  },
} satisfies ViteUserConfig;
