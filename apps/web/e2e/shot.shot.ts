import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { mockApi } from './mock-api';
import { parseShotArgs, type ShotPage } from '../scripts/shot-args';

/**
 * HIVE-113: renders one page to .shots/<name>.png (run via `pnpm --filter @ab/web shot`, see scripts/shot.ts).
 * Plain page.screenshot, never toHaveScreenshot: nothing under __screenshots__ is written.
 */
const parsed = parseShotArgs(JSON.parse(process.env.SHOT_ARGS ?? '[]') as string[]);

const routes: Record<ShotPage, string> = {
  login: '/login',
  '2fa': '/login',
  board: '/p/HIVE',
  settings: '/p/HIVE/settings',
  machines: '/machines',
  'ticket-detail': '/p/HIVE/t/HIVE-1',
};

test('shot', async ({ page }) => {
  if (!parsed.ok) throw new Error(parsed.error);
  const { page: name, viewport, state } = parsed.args;
  await page.setViewportSize(viewport === 'handy' ? { width: 390, height: 844 } : { width: 1280, height: 800 });
  const auth = name === 'login' || name === '2fa';
  await mockApi(page, { signedIn: !auth, mfa: name === '2fa', state });
  await page.goto(routes[name]);
  if (name === '2fa') {
    await page.getByLabel('Benutzername').fill('sven');
    await page.getByLabel('Passwort').fill('geheimes-passwort');
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await page.getByLabel('Sechsstelliger Code').waitFor();
  } else if (state === 'laden') await page.waitForTimeout(1500);
  else await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  const dir = join(process.cwd(), '.shots');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${parsed.args.name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`Screenshot: ${file}`);
});
