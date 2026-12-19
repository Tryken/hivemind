import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

/** HIVE-257: Referenzbilder liegen im Ordner der Web-Bilder, damit update-screenshots alles einsammelt. */
const SHOTS = resolve(__dirname, '../web/e2e/__screenshots__/{platform}/{arg}');

/**
 * Screenshot-Tests der Electron-Fenster (pnpm --filter @ab/local-agent e2e). Die App startet im Testmodus (HM_E2E),
 * ohne Server, Tray und Token. Referenzen entstehen in der CI (Linux, xvfb): `e2e:update`, nicht unter Windows.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, threshold: 0.2, animations: 'disabled' } },
  projects: [
    { name: 'dunkel', metadata: { colorScheme: 'dark' }, snapshotPathTemplate: `${SHOTS}{ext}` },
    { name: 'hell', metadata: { colorScheme: 'light' }, snapshotPathTemplate: `${SHOTS}-hell{ext}` },
  ],
});
