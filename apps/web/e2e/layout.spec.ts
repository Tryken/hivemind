import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mock-api';

/** HIVE-145: the page itself must never scroll past the app shell. */
const metrics = (page: Page) =>
  page.evaluate(() => {
    const d = document.documentElement;
    return {
      docH: d.scrollHeight - innerHeight,
      docW: d.scrollWidth - innerWidth,
      bodyW: document.body.scrollWidth - innerWidth,
    };
  });

const noPageScroll = async (page: Page) => {
  const m = await metrics(page);
  expect(m.docH).toBeLessThanOrEqual(0);
  expect(m.docW).toBeLessThanOrEqual(0);
  expect(m.bodyW).toBeLessThanOrEqual(0);
};

test.describe('Desktop 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const state of [undefined, 'leer'] as const) {
    test(`Board scrollt die Seite nicht (${state ?? 'voll'})`, async ({ page }) => {
      await mockApi(page, { signedIn: true, ...(state ? { state } : {}) });
      await page.goto('/p/HIVE');
      await page.waitForLoadState('networkidle');
      await page.mouse.wheel(0, 2000);
      await noPageScroll(page);
    });
  }

  for (const path of ['/posteingang', '/settings/security', '/agents', '/p/HIVE/docs']) {
    test(`Seite ${path} ohne Seitenscroll`, async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await noPageScroll(page);
    });
  }
});

for (const size of [
  { width: 390, height: 844 },
  { width: 500, height: 800 },
]) {
  test.describe(`Handy ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });

    test('Board ohne seitliches Scrollen', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto('/p/HIVE');
      await expect(page.getByRole('tab', { name: /Bereit/ })).toBeVisible();
      await page.waitForTimeout(400);
      await noPageScroll(page);
      const board = await page.getByTestId('mobile-board').evaluate((e) => e.scrollWidth - e.clientWidth);
      expect(board).toBeLessThanOrEqual(0);
    });

    for (const path of ['/posteingang', '/settings/security', '/agents', '/p/HIVE/docs']) {
      test(`Seite ${path} ohne Seitenscroll`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await noPageScroll(page);
      });
    }
  });
}
