import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mock-api';

/**
 * HIVE-145: the page itself must never scroll past the app shell.
 *
 * GRENZE DIESER PRUEFUNG: Gemessen wurde, dass diese Tests im Mock auch OHNE
 * den Layout-Fix (App.tsx, MobileBoard.tsx, BoardPage.tsx auf dev-Stand) gruen
 * laufen. Der Mock reproduziert weder die ~400 px Ueberscroll auf dem Desktop
 * noch das seitliche Scrollen im schmalen Windows-Fenster. Die Tests sind ein
 * Regressionsschutz, KEIN Beweis, dass der Fehler behoben ist. Die Ursache
 * muss in der echten Oberflaeche (DevTools) geprueft werden.
 */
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

  for (const state of [undefined, 'leer', 'viel'] as const) {
    test(`Board scrollt die Seite nicht (${state ?? 'voll'})`, async ({ page }) => {
      await mockApi(page, { signedIn: true, ...(state ? { state } : {}) });
      await page.goto('/p/HIVE');
      await page.waitForLoadState('networkidle');
      const board = page.getByTestId('board-columns');
      await expect(board).toBeVisible();
      await page.mouse.move(700, 450);
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(200);
      await noPageScroll(page);
      const m = await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const b = document.querySelector('[data-testid="board-columns"]')!;
        return {
          scrollY: window.scrollY,
          mainOver: main.scrollHeight - main.clientHeight,
          boardOver: b.scrollHeight - b.clientHeight,
          boardBottom: b.getBoundingClientRect().bottom,
          inner: innerHeight,
        };
      });
      expect(m.scrollY).toBe(0);
      expect(m.mainOver).toBeLessThanOrEqual(0);
      expect(m.boardOver).toBeLessThanOrEqual(0);
      // the board's horizontal scrollbar sits on its bottom edge, which must be the window edge
      expect(m.boardBottom).toBeLessThanOrEqual(m.inner);
      expect(m.boardBottom).toBeGreaterThan(m.inner - 2);
      if (state === 'viel') {
        const col = await page
          .locator('[data-testid="board-columns"] .overflow-y-auto')
          .first()
          .evaluate((e) => ({ over: e.scrollHeight - e.clientHeight, top: e.scrollTop }));
        expect(col.over).toBeGreaterThan(0);
      }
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

// HIVE-266: Desktop-Layout bei 1280 px
test.describe('Desktop 1280x800 (HIVE-266)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('„Spalte hinzufügen“ liegt voll im Viewport', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.waitForLoadState('networkidle');
    // Das Board scrollt waagerecht; am Ende muss der Button voll sichtbar sein.
    await page.getByTestId('board-columns').evaluate((e) => {
      e.scrollLeft = e.scrollWidth;
    });
    const btn = page.getByRole('button', { name: 'Spalte hinzufügen' });
    await expect(btn).toBeVisible();
    const box = await btn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
  });

  test('Speichern-Leiste überlappt „Projektdokument“ nicht', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/settings');
    await page.waitForLoadState('networkidle');
    const field = await page.getByLabel('Projektdokument (Markdown)').boundingBox();
    const bar = await page.getByRole('group', { name: 'Änderungen dieses Abschnitts' }).first().boundingBox();
    expect(field).not.toBeNull();
    expect(bar).not.toBeNull();
    expect(bar!.y).toBeGreaterThanOrEqual(field!.y + field!.height - 1);
  });

  test('Backlog: Punkte-Zelle steht in jeder Zeile an gleicher x-Position', async ({ page }) => {
    await mockApi(page, { signedIn: true, backlog: true });
    await page.goto('/p/HIVE/backlog');
    await page.getByTestId('backlog-row').first().waitFor();
    await page.waitForLoadState('networkidle');
    const xs = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="backlog-row"]')].map((row) => {
        const last = row.lastElementChild as HTMLElement;
        return Math.round(last.getBoundingClientRect().left);
      }),
    );
    expect(xs.length).toBeGreaterThan(1);
    expect(new Set(xs).size).toBe(1);
  });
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
      // active column fills the width; only the tab list may scroll sideways
      const w = await page.evaluate(() => {
        const mb = document.querySelector('[data-testid="mobile-board"]')!;
        const col = mb.querySelector('.overflow-y-auto')!;
        const tabs = mb.querySelector('[role="tablist"]')!;
        return {
          board: mb.getBoundingClientRect().width,
          col: col.getBoundingClientRect().width,
          colRight: col.getBoundingClientRect().right,
          tabsOwn: tabs.scrollWidth - tabs.clientWidth,
          inner: innerWidth,
        };
      });
      expect(w.col).toBeGreaterThanOrEqual(w.board - 40);
      expect(w.colRight).toBeLessThanOrEqual(w.inner);
      expect(w.tabsOwn).toBeGreaterThanOrEqual(0);
    });

    // HIVE-177: nichts darf seitlich überlaufen (scrollWidth <= clientWidth)
    for (const path of ['/p/HIVE', '/p/HIVE/chat', '/posteingang', '/p/HIVE/t/HIVE-1']) {
      test(`Kein Überlauf auf ${path}`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(400);
        const over = await page.evaluate(() =>
          [document.documentElement, document.body, document.querySelector('main')!].map((e) => e.scrollWidth - e.clientWidth),
        );
        for (const o of over) expect(o).toBeLessThanOrEqual(0);
      });
    }

    for (const path of ['/posteingang', '/settings/security', '/agents', '/p/HIVE/docs', '/p/HIVE/chat', '/p/HIVE']) {
      test(`Seite ${path} ohne Seitenscroll`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await noPageScroll(page);
        const main = await page.evaluate(() => {
          const m = document.querySelector('main')!;
          return m.scrollWidth - m.clientWidth;
        });
        expect(main).toBeLessThanOrEqual(0);
      });

      test(`Seite ${path}: Kopfzeile und Leiste bleiben nach dem Scrollen`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        const header = page.locator('header').first();
        const bar = page.getByRole('navigation', { name: 'Hauptnavigation' });
        const before = { h: await header.boundingBox(), b: await bar.boundingBox() };
        await page.evaluate(() => {
          const m = document.querySelector('main')!;
          m.scrollTop = m.scrollHeight;
        });
        await page.waitForTimeout(200);
        expect(await header.boundingBox()).toEqual(before.h);
        expect(await bar.boundingBox()).toEqual(before.b);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      });
    }

    test('Reduced Motion: Layout bleibt fest und ohne Überlauf', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mockApi(page, { signedIn: true });
      await page.goto('/posteingang');
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
      await noPageScroll(page);
    });
  });
}
