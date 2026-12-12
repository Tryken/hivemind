import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Perf-Test für das große Board (Projekt PERF aus `pnpm perf:seed`).
 * Schwellwerte werden nur mit PERF_ENFORCE=1 hart geprüft, sonst nur geloggt.
 * Zugang: PERF_USER / PERF_PASSWORD (bestehender Nutzer ohne 2FA), nie im Repo oder Report.
 */
const ENFORCE = process.env.PERF_ENFORCE === '1';
const PROJECT_KEY = process.env.PERF_PROJECT_KEY ?? 'PERF';
const LIMITS = { medianMs: 16.7, p95Ms: 20, firstPaintMs: 300 };

interface FrameStats {
  frames: number;
  medianMs: number;
  p95Ms: number;
}

function stats(deltas: number[]): FrameStats {
  const s = [...deltas].sort((a, b) => a - b);
  const at = (q: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0);
  const round = (n: number) => Math.round(n * 100) / 100;
  return { frames: s.length, medianMs: round(at(0.5)), p95Ms: round(at(0.95)) };
}

async function startFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__frames = [];
    w.__run = true;
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push(now - last);
      last = now;
      if (w.__run) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrames(page: Page): Promise<FrameStats> {
  const deltas = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean };
    w.__run = false;
    return w.__frames.slice(1);
  });
  return stats(deltas);
}

test('großes Board bleibt flüssig', async ({ page, context, baseURL }, info) => {
  const username = process.env.PERF_USER;
  const password = process.env.PERF_PASSWORD;
  if (!username || !password) throw new Error('PERF_USER und PERF_PASSWORD müssen gesetzt sein.');

  const login = await context.request.post(`${baseURL}/api/auth/login`, { data: { username, password } });
  expect(login.ok(), 'Login fehlgeschlagen (2FA muss für den Perf-Nutzer aus sein)').toBe(true);

  // Erster Aufruf: füllt Caches.
  await page.goto(`/p/${PROJECT_KEY}`);
  const firstColumn = page.locator('section[aria-label="Neu"]');
  await expect(firstColumn).toBeVisible({ timeout: 30_000 });
  await expect(firstColumn.locator('[data-index="0"]')).toBeVisible();

  // Scroll-Messung: jeweils die Kartenliste jeder Spalte nach unten und zurück.
  await startFrames(page);
  const scrollers = page.locator('section[aria-label] > div.overflow-y-auto');
  const n = await scrollers.count();
  for (let i = 0; i < n; i++) {
    const el = scrollers.nth(i);
    await el.evaluate(async (node) => {
      const step = 60;
      for (let y = 0; y < node.scrollHeight; y += step) {
        node.scrollTop = y;
        await new Promise((r) => requestAnimationFrame(r));
      }
      node.scrollTop = 0;
      await new Promise((r) => requestAnimationFrame(r));
    });
  }
  const scroll = await stopFrames(page);

  // Drag-Simulation: Karte per Maus in die nächste Spalte ziehen, dann mit Escape abbrechen (keine Datenänderung).
  const card = firstColumn.locator('[data-index="0"]').first();
  const from = (await card.boundingBox())!;
  const target = (await page.locator('section[aria-label="Rückfrage / Freigabe"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await startFrames(page);
  const steps = 90;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      from.x + from.width / 2 + ((target.x + target.width / 2 - from.x - from.width / 2) * i) / steps,
      from.y + from.height / 2 + (200 * i) / steps,
    );
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  const drag = await stopFrames(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  // Zweiter Aufruf in neuer Seite desselben Kontexts (HTTP-Cache, Login bleibt).
  const second = await context.newPage();
  await second.goto(`/p/${PROJECT_KEY}`);
  await expect(second.locator('section[aria-label="Neu"] [data-index="0"]').first()).toBeVisible({ timeout: 30_000 });
  const firstPaintMs = await second.evaluate(() => {
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return fcp ? Math.round(fcp.startTime) : -1;
  });

  const report = {
    createdAt: new Date().toISOString(),
    viewport: info.project.use.viewport,
    project: PROJECT_KEY,
    limits: LIMITS,
    enforced: ENFORCE,
    scroll,
    drag,
    firstPaintMs,
  };
  const dir = resolve(process.cwd(), 'perf-report');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'board.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  if (ENFORCE) {
    for (const [name, s] of [['Scroll', scroll], ['Drag', drag]] as const) {
      expect(s.medianMs, `${name}: Median`).toBeLessThanOrEqual(LIMITS.medianMs);
      expect(s.p95Ms, `${name}: p95`).toBeLessThanOrEqual(LIMITS.p95Ms);
    }
    expect(firstPaintMs, 'First Paint (zweiter Aufruf)').toBeGreaterThan(0);
    expect(firstPaintMs, 'First Paint (zweiter Aufruf)').toBeLessThan(LIMITS.firstPaintMs);
  }
});
