import { defineConfig } from '@playwright/test';

const BASE_URL = 'http://localhost:5175';
const SHOTS = '{testDir}/__screenshots__/{platform}/{arg}';
/** HIVE-258: das Theme kommt aus localStorage `ab-theme` (src/theme.ts) und aus prefers-color-scheme. */
const theme = (mode: 'dark' | 'light') => ({
  colorScheme: mode,
  storageState: { cookies: [], origins: [{ origin: BASE_URL, localStorage: [{ name: 'ab-theme', value: mode }] }] },
});

/**
 * HIVE-35: Screenshot-Tests (pnpm --filter @ab/web e2e). Die API wird im Test gemockt, nur Vite läuft.
 * Referenzbilder entstehen in der CI (Linux): `pnpm --filter @ab/web e2e:update`, nicht unter Windows.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  workers: 1,
  // Ein wackeliger Screenshot (z. B. rueckfrage-verlauf-desktop nach Tab-Wechseln) darf in der CI einmal neu laufen;
  // Playwright meldet ihn dann als „flaky“, statt Ticket-Branches rot zu machen und Agenten in Schleifen zu schicken.
  retries: process.env.CI ? 1 : 0,
  // GitHub-Reporter: Fehlschläge erscheinen als Annotationen am CI-Lauf (lesbar ohne Log-Zugriff)
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, threshold: 0.2, animations: 'disabled' } },
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 800 },
    browserName: 'chromium',
    reducedMotion: 'reduce',
    locale: 'de-DE',
  },
  // HIVE-258: jede Ansicht dunkel (Dateiname wie bisher) und hell (Suffix -hell). Die CI startet je Projekt
  // einen eigenen Job (--project=dunkel / --project=hell), beide laufen parallel.
  projects: [
    { name: 'dunkel', use: theme('dark'), snapshotPathTemplate: `${SHOTS}{ext}` },
    { name: 'hell', use: theme('light'), snapshotPathTemplate: `${SHOTS}-hell{ext}` },
  ],
  webServer: {
    command: 'pnpm exec vite --port 5175 --strictPort',
    url: 'http://localhost:5175',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
