import { defineConfig } from '@playwright/test';

/**
 * HIVE-35: Screenshot-Tests (pnpm --filter @ab/web e2e). Die API wird im Test gemockt, nur Vite läuft.
 * Referenzbilder entstehen in der CI (Linux): `pnpm --filter @ab/web e2e:update`, nicht unter Windows.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  use: {
    baseURL: 'http://localhost:5174',
    viewport: { width: 1280, height: 800 },
    browserName: 'chromium',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    locale: 'de-DE',
  },
  webServer: {
    command: 'pnpm exec vite --port 5174 --strictPort',
    url: 'http://localhost:5174',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
