import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mock-api';

/**
 * HIVE-147: after the drop the card must only move towards its final slot (no step back, no wobble).
 * The position of the last `article` with the ticket key (the drag overlay while it exists, afterwards the card)
 * is sampled every animation frame for 600 ms, starting at the drop.
 *
 * GRENZE: Diese Tests konnten lokal nicht ausgefuehrt werden (kein Playwright lokal, siehe Ticket). Sie laufen in CI.
 */
interface MoveOpts {
  delayMs?: number;
  fail?: boolean;
  /** send the WS event before the HTTP answer */
  wsFirst?: boolean;
}

const t1 = {
  id: 't1',
  projectId: 'p1',
  key: 'HIVE-1',
  number: 1,
  columnId: 'c1',
  position: 1,
  title: 'Login prüfen',
  description: 'Beschreibung des Tickets.',
  priority: 2,
  storyPoints: 3,
  assignedRole: null,
  commentCount: 0,
  tags: [],
  systemTags: [],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  blockedBy: [],
};

async function setup(page: Page, opts: MoveOpts = {}, state?: 'viel') {
  await mockApi(page, { signedIn: true, ...(state ? { state } : {}) });
  let socket: { send: (m: string) => void } | null = null;
  await page.routeWebSocket(/\/api\/events/, (ws) => {
    socket = ws;
  });
  // the answer carries the real ticket (same title/height), so only column and position change
  const known = new Map<string, typeof t1>();
  page.on('response', async (res) => {
    if (!/\/api\/projects\/HIVE\/board$/.test(new URL(res.url()).pathname)) return;
    const b = (await res.json().catch(() => null)) as { tickets?: (typeof t1)[] } | null;
    for (const t of b?.tickets ?? []) known.set(t.key, t);
  });
  await page.route(
    (u) => /^\/api\/tickets\/HIVE-\d+\/move$/.test(u.pathname),
    async (route) => {
      const body = route.request().postDataJSON() as { columnId: string; position: number };
      const key = /\/tickets\/(HIVE-\d+)\/move$/.exec(new URL(route.request().url()).pathname)![1]!;
      const n = Number(key.slice(5));
      const orig = known.get(key) ?? { ...t1, id: `t${n}`, key, number: n };
      const moved = { ...orig, columnId: body.columnId, position: body.position };
      const event = JSON.stringify({ id: 'e1', type: 'event', payload: { name: 'ticket.upserted', data: moved } });
      if (opts.wsFirst) socket?.send(event);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.fail) return route.fulfill({ status: 500, json: { message: 'Interner Fehler' } });
      return route.fulfill({ status: 200, json: moved });
    },
  );
  await page.goto('/p/HIVE');
  await expect(page.getByTestId('board-columns')).toBeVisible();
}

/** records the top-left corner of the last article containing `key` for 600 ms; resolves with the samples */
function startRecording(page: Page, key: string) {
  return page.evaluate((k) => {
    return new Promise<{ x: number; y: number; n: number }[]>((resolve) => {
      const out: { x: number; y: number; n: number }[] = [];
      const t0 = performance.now();
      const tick = () => {
        const all = [...document.querySelectorAll('article')].filter((a) => a.textContent?.includes(k));
        const el = all[all.length - 1];
        if (el) {
          const r = el.getBoundingClientRect();
          out.push({ x: r.left, y: r.top, n: all.length });
        }
        if (performance.now() - t0 < 600) requestAnimationFrame(tick);
        else resolve(out);
      };
      requestAnimationFrame(tick);
    });
  }, key);
}

/** the distance to the final position never grows (1.5 px tolerance) */
function expectMonotone(samples: { x: number; y: number }[]) {
  expect(samples.length).toBeGreaterThan(5);
  const end = samples[samples.length - 1]!;
  const dist = samples.map((s) => Math.hypot(s.x - end.x, s.y - end.y));
  for (let i = 1; i < dist.length; i++) expect(dist[i]!).toBeLessThanOrEqual(dist[i - 1]! + 1.5);
  return end;
}

async function drag(page: Page, key: string, targetLabel: string, below?: string) {
  const card = page.locator('article', { hasText: key }).first();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const col = (await page.locator(`[aria-label="${targetLabel}"]`).first().boundingBox())!;
  let x = col.x + col.width / 2;
  let y = col.y + 120;
  if (below) {
    const b = (await page.locator('article', { hasText: below }).first().boundingBox())!;
    x = b.x + b.width / 2;
    y = b.y + b.height - 4;
  }
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 });
  await page.mouse.move(x, y, { steps: 12 });
  await page.waitForTimeout(100);
  const rec = startRecording(page, key);
  await page.mouse.up();
  return rec;
}

test.describe('Karte nach dem Loslassen', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const variants: [string, MoveOpts][] = [
    ['sofort', {}],
    ['Server antwortet nach 500 ms', { delayMs: 500 }],
    ['WS-Ereignis vor der Antwort', { wsFirst: true, delayMs: 200 }],
  ];

  for (const [name, opts] of variants) {
    test(`andere Spalte, ${name}: kein Rueckwaertsschritt`, async ({ page }) => {
      await setup(page, opts);
      const samples = await drag(page, 'HIVE-1', 'Fertig');
      const end = expectMonotone(await samples);
      const col = (await page.locator('[aria-label="Fertig"]').first().boundingBox())!;
      expect(end.x).toBeGreaterThanOrEqual(col.x - 1);
      expect(end.x).toBeLessThanOrEqual(col.x + col.width);
      await expect(page.locator('[aria-label="Fertig"]').getByText('HIVE-1', { exact: true }).first()).toBeVisible();
    });
  }

  test('gleiche Spalte: kein Rueckwaertsschritt', async ({ page }) => {
    await setup(page, { delayMs: 500 }, 'viel');
    // „HIVE-100“ = „Lange Spalte 1“, „HIVE-102“ = „Lange Spalte 3“ (eindeutige Teilstrings)
    const samples = await drag(page, 'HIVE-100', 'Bereit', 'HIVE-102');
    expectMonotone(await samples);
  });

  test('Spaltenmenue: Karte springt ohne Rueckwaertsschritt', async ({ page }) => {
    await setup(page, { delayMs: 500 });
    await page.locator('article', { hasText: 'HIVE-1' }).first().click({ button: 'right' });
    const rec = startRecording(page, 'HIVE-1');
    await page.getByRole('menuitem', { name: /Fertig/ }).first().click();
    expectMonotone(await rec);
    await expect(page.locator('[aria-label="Fertig"]').getByText('HIVE-1', { exact: true }).first()).toBeVisible();
  });

  test('Serverfehler: Karte springt zurueck, Fehlermeldung erscheint', async ({ page }) => {
    await setup(page, { fail: true });
    await drag(page, 'HIVE-1', 'Fertig');
    await expect(page.getByText('Verschieben fehlgeschlagen').first()).toBeVisible();
    await expect(page.locator('[aria-label="Bereit"]').getByText('HIVE-1', { exact: true }).first()).toBeVisible();
  });

  test('prefers-reduced-motion: nur Setzen an die neue Stelle', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page, { delayMs: 300 });
    const samples = await (await drag(page, 'HIVE-1', 'Fertig'));
    const distinct = new Set(samples.map((s) => `${Math.round(s.x)}:${Math.round(s.y)}`));
    expect(distinct.size).toBeLessThanOrEqual(2);
    expectMonotone(samples);
  });
});
