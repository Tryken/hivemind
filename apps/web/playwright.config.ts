import { defineConfig } from '@playwright/test';

/** Eigener Lauf (pnpm perf:test), nicht Teil von `pnpm test`. Braucht laufende Dev-Server und `pnpm perf:seed`. */
export default defineConfig({
  testDir: './perf',
  testMatch: '*.perf.ts',
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.PERF_BASE_URL ?? 'http://localhost:5173',
    viewport: { width: 1920, height: 1080 },
    browserName: 'chromium',
  },
});
