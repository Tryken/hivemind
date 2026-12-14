import { defineConfig } from '@playwright/test';

/** HIVE-113: config of `pnpm --filter @ab/web shot` (renders one page, no reference images). */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.shot.ts',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5175',
    browserName: 'chromium',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    locale: 'de-DE',
  },
  webServer: {
    command: 'pnpm exec vite --port 5175 --strictPort',
    url: 'http://localhost:5175',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
