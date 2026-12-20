import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';

/** HIVE-264: Handy-Ansichten (390 px) laufen nicht seitlich über. */
const routes = [
  '/p/HIVE',
  '/p/HIVE/backlog',
  '/p/HIVE/archive',
  '/p/HIVE/chat',
  '/p/HIVE/design',
  '/p/HIVE/usage',
  '/p/HIVE/settings',
  '/p/HIVE/settings/github',
  '/machines',
  '/agents',
  '/posteingang',
  '/settings/security',
  '/settings/notifications',
  '/settings/server',
];

test.describe('Handy 390 px: kein Überlauf', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const path of routes) {
    test(`scrollWidth <= innerWidth auf ${path}`, async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over).toBeLessThanOrEqual(0);
    });
  }

  test('Einstellungs-Tabs scrollen im Container', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/settings');
    await page.waitForLoadState('networkidle');
    const tabs = page.getByTestId('settings-tabs');
    await expect(tabs).toBeVisible();
    const m = await tabs.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
    expect(m.sw).toBeGreaterThan(m.cw);
  });

  test('Theme-Umschalter liegt unter 400 px im Mehr-Blatt', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Mehr' }).click();
    const theme = page.getByTestId('more-theme');
    await expect(theme).toBeVisible();
    expect(await theme.locator('button').count()).toBeGreaterThan(0);
  });
});
