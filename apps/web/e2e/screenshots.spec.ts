import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';

/** HIVE-262: Vorschaubilder im Kommentar (CommentBody), Layout bei Handy- und Desktop-Breite; Klick öffnet den Bildbetrachter. */
for (const v of [
  { name: 'Handy', viewport: { width: 390, height: 844 } },
  { name: 'Desktop', viewport: { width: 1440, height: 900 } },
]) {
  test.describe(`Kommentar-Screenshots ${v.name}`, () => {
    test.use({ viewport: v.viewport });

    test('zeigt zwei Vorschaubilder innerhalb der Breite und öffnet den Bildbetrachter', async ({ page }) => {
      await mockApi(page, { signedIn: true, screenshots: true });
      await page.goto('/p/HIVE/t/HIVE-1');
      const buttons = page.getByRole('button', { name: /vergrößern$/ });
      await expect(buttons).toHaveCount(2);
      await expect(page.getByText(/attachment:HIVE-1/)).toHaveCount(0);
      const boxes = [await buttons.nth(0).boundingBox(), await buttons.nth(1).boundingBox()];
      const imgs = [await buttons.nth(0).locator('img').boundingBox(), await buttons.nth(1).locator('img').boundingBox()];
      for (const i of imgs) expect(i!.width).toBeLessThanOrEqual(320);
      for (const b of boxes) expect(b!.x + b!.width).toBeLessThanOrEqual(v.viewport.width);
      const doc = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(doc).toBeLessThanOrEqual(0);
      await expect(buttons.nth(1).locator('img')).toHaveJSProperty('complete', true);
      await expect(page).toHaveScreenshot(`kommentar-vorschau-${v.name.toLowerCase()}.png`, { fullPage: true });
      await buttons.nth(0).click();
      await expect(page.getByRole('dialog', { name: /^Bildansicht:/ })).toBeVisible();
    });

    test('reiner Textkommentar zeigt keine Vorschaubilder', async ({ page }) => {
      await mockApi(page, { signedIn: true, screenshots: true });
      await page.goto('/p/HIVE/t/HIVE-1');
      await expect(page.getByText('Reiner Textkommentar.')).toBeVisible();
      await expect(page.getByRole('button', { name: /vergrößern$/ })).toHaveCount(2);
    });
  });
}
