import { defineConfig } from '@playwright/test';

/**
 * HIVE-35: Screenshot-Tests (pnpm --filter @ab/web e2e). Die API wird im Test gemockt, nur Vite läuft.
 * Referenzbilder entstehen in der CI (Linux): `pnpm --filter @ab/web e2e:update`, nicht unter Windows.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{arg}{ext}',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  // GitHub-Reporter: Fehlschläge erscheinen als Annotationen am CI-Lauf (lesbar ohne Log-Zugriff)
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, threshold: 0.2, animations: 'disabled' } },
  use: {
    baseURL: 'http://localhost:5175',
    viewport: { width: 1280, height: 800 },
    browserName: 'chromium',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    locale: 'de-DE',
  },
  webServer: {
    command: 'pnpm exec vite --port 5175 --strictPort',
    url: 'http://localhost:5175',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
