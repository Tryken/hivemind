import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';

/** HIVE-179: Vorschaubilder im Kommentar, Layout bei Handy- und Desktop-Breite (Assertions auf Breite/Umbruch). */
for (const v of [
  { name: 'Handy', viewport: { width: 390, height: 844 } },
  { name: 'Desktop', viewport: { width: 1440, height: 900 } },
]) {
  test.describe(`Kommentar-Screenshots ${v.name}`, () => {
    test.use({ viewport: v.viewport });

    test('zeigt zwei Vorschaubilder innerhalb der Breite und verlinkt auf die Anhänge', async ({ page }) => {
      await mockApi(page, { signedIn: true, screenshots: true });
      await page.goto('/p/HIVE/t/HIVE-1');
      const list = page.getByRole('list', { name: 'Screenshots' });
      await expect(list).toBeVisible();
      const links = list.getByRole('link');
      await expect(links).toHaveCount(2);
      const boxes = [await links.nth(0).boundingBox(), await links.nth(1).boundingBox()];
      const imgs = [await links.nth(0).locator('img').boundingBox(), await links.nth(1).locator('img').boundingBox()];
      for (const i of imgs) expect(i!.width).toBeLessThanOrEqual(320);
      for (const b of boxes) expect(b!.x + b!.width).toBeLessThanOrEqual(v.viewport.width);
      const doc = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(doc).toBeLessThanOrEqual(0);
      await expect(links.nth(1).locator('img')).toHaveJSProperty('complete', true);
      await expect(page).toHaveScreenshot(`kommentar-vorschau-${v.name.toLowerCase()}.png`, { fullPage: true });
      await links.nth(0).click();
      await expect(page).toHaveURL(/#anhaenge$/);
    });

    test('reiner Textkommentar zeigt keine Vorschaubilder', async ({ page }) => {
      await mockApi(page, { signedIn: true, screenshots: true });
      await page.goto('/p/HIVE/t/HIVE-1');
      await expect(page.getByText('Reiner Textkommentar.')).toBeVisible();
      await expect(page.getByRole('list', { name: 'Screenshots' })).toHaveCount(1);
    });
  });
}
