import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * HIVE-257: Screenshots der Fenster der Windows-App (Linux, xvfb). Die App läuft im Testmodus (HM_E2E, siehe main.ts):
 * kein Server, kein Tray, kein Schlüsselbund; Testdaten sind Platzhalter. Das Tray-Menü wird bewusst nicht fotografiert.
 */
const MAIN = resolve(__dirname, '../dist/main.js');

interface Scenario {
  name: string;
  state: 'unconfigured' | 'online' | 'unauthorized';
  area: string;
  update?: { phase: string; version?: string; percent?: number; message?: string };
  settings?: boolean;
}

const SCENARIOS: Scenario[] = [
  { name: 'kopplung', state: 'unconfigured', area: 'status' },
  { name: 'status', state: 'online', area: 'status', settings: true, update: { phase: 'none' } },
  { name: 'einstellungen', state: 'online', area: 'einstellungen', settings: true, update: { phase: 'none' } },
  { name: 'werkzeuge', state: 'online', area: 'werkzeuge', settings: true },
  { name: 'update', state: 'online', area: 'einstellungen', settings: true, update: { phase: 'ready', version: '9.9.9' } },
  { name: 'fehler', state: 'unauthorized', area: 'status', settings: true, update: { phase: 'error', message: 'Testfehler' } },
];

for (const s of SCENARIOS) {
  test(`app-${s.name}`, async () => {
    const info = test.info();
    const dir = mkdtempSync(join(tmpdir(), 'hm-e2e-'));
    if (s.settings) {
      writeFileSync(
        join(dir, 'settings.json'),
        JSON.stringify({ serverUrl: 'https://hivemind.example.test', machineName: 'Test-Rechner', autostart: false, autoUpdate: true }),
      );
    }
    const colorScheme = info.project.metadata.colorScheme as 'dark' | 'light';
    const app = await electron.launch({
      args: [MAIN, '--no-sandbox', `--user-data-dir=${dir}`],
      colorScheme,
      env: { ...process.env, HM_E2E: JSON.stringify({ state: s.state, update: s.update }), TZ: 'UTC', LANG: 'de_DE.UTF-8' },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      await page.evaluate((h) => (location.hash = h), s.area);
      await expect(page.locator('#state')).not.toBeEmpty();
      await expect(page.locator('#app-version')).not.toBeEmpty();
      await expect(page.locator('#token')).not.toBeEmpty();
      await expect(page.locator('#prereq')).toHaveAttribute('aria-busy', 'false');
      await expect(page).toHaveScreenshot(`app-${s.name}.png`, { mask: [page.locator('#app-version')] });
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
