import { expect, test } from '@playwright/test';
import { mockApi } from './mock-api';

/** HIVE-176: Agenten-Seite bei Handy-Breite: langer Titel wird gekürzt, Tokens/Status überdecken nichts. */
const run = {
  id: 'r1',
  ticketId: 't1',
  projectId: 'p1',
  role: 'developer',
  model: 'claude-sonnet',
  status: 'running',
  inputTokens: 120000,
  outputTokens: 34000,
  cacheTokens: 800000,
  turns: 12,
  error: null,
  startedAt: null,
  finishedAt: null,
  createdAt: '2026-12-18T10:00:00.000Z',
  live: { inputTokens: 120000, outputTokens: 34000, cacheTokens: 800000, turns: 12, step: 'Edit src/a.ts', at: '2026-12-18T10:00:00.000Z' },
  ticketKey: 'HIVE-176',
  ticketTitle: 'Ein sehr langer Projekt- und Ticketname, der auf dem Handy mit Ellipse gekürzt werden muss',
  projectKey: 'HIVE',
  machineName: 'Arbeitsrechner',
  waitReason: null,
  queueRank: null,
  queueReason: null,
};

for (const v of [
  { name: 'Handy', viewport: { width: 390, height: 844 } },
  { name: 'Desktop', viewport: { width: 1440, height: 900 } },
]) {
  test.describe(`Agenten-Seite ${v.name}`, () => {
    test.use({ viewport: v.viewport });

    test('Zeile bricht um, nichts läuft über', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.route('**/runs/active', (route) => route.fulfill({ json: [run] }));
      await page.goto('/agents');
      const title = page.getByText('Ein sehr langer Projekt- und Ticketname');
      await expect(title).toBeVisible();
      const box = await title.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(v.viewport.width);
      const doc = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(doc).toBeLessThanOrEqual(0);
      // Schrift fertig geladen, sonst verschiebt ein später Umbruch das Bild von Lauf zu Lauf
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      await expect(page).toHaveScreenshot(`agenten-zeile-umbruch-${v.name.toLowerCase()}.png`, { fullPage: true });
    });
  });
}
