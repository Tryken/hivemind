// HIVE-268: fasst Screenshots zu Übersichtsbildern zusammen (je 4 Bilder, Dateiname darüber), damit ein Agent
// viele Bilder mit wenigen Tokens ansehen kann. Nutzt das Playwright-Chromium des Repos, keine zusätzlichen Pakete.
// Aufruf: pnpm --filter @ab/web sheets [muster]   (muster: Teil des Dateinamens, z. B. "-hell" oder "board")
// Ergebnis: apps/web/e2e/_sheets/desktop-01.png …, handy-01.png …, entwurf-01.png … (nicht im Git)
import { chromium } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, '__screenshots__', 'linux');
const drafts = join(here, '..', '..', '..', 'design', 'drafts');
const out = join(here, '_sheets');
const filter = process.argv.slice(2).find((a) => a !== '--') ?? '';

/** PNG-Größe aus dem IHDR-Block, ohne Bildbibliothek. */
const size = (file) => {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};
const list = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.png') && f.includes(filter))
    .sort()
    .map((f) => ({ name: f.slice(0, -4), file: join(dir, f), ...size(join(dir, f)) }));

const app = list(shots);
const groups = {
  desktop: app.filter((i) => i.w >= 600),
  handy: app.filter((i) => i.w < 600),
  entwurf: (() => {
    try {
      return list(drafts);
    } catch {
      return [];
    }
  })(),
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {});
const page = await browser.newPage();
let count = 0;
for (const [kind, items] of Object.entries(groups)) {
  // Desktop und Entwürfe 2×2 (je Bild 780 breit), Handy 4 nebeneinander (je 390 breit): lange Kante ≤ 1568
  const cols = kind === 'handy' ? 4 : 2;
  const cell = kind === 'handy' ? 390 : 780;
  const maxH = kind === 'handy' ? 1100 : 560;
  for (let i = 0; i < items.length; i += 4) {
    const part = items.slice(i, i + 4);
    const tiles = part
      .map(
        (p) =>
          `<figure><figcaption>${p.name}</figcaption><img src="data:image/png;base64,${readFileSync(p.file).toString('base64')}"></figure>`,
      )
      .join('');
    await page.setViewportSize({ width: cols * cell, height: 100 });
    await page.setContent(
      `<style>body{margin:0;background:#fff;display:grid;grid-template-columns:repeat(${cols},${cell}px)}
       figure{margin:0;padding:2px;box-sizing:border-box}figcaption{font:bold 13px sans-serif;color:#c00;height:18px;overflow:hidden}
       img{display:block;max-width:100%;max-height:${maxH}px;object-fit:contain;object-position:top left}</style>${tiles}`,
    );
    const name = `${kind}-${String(i / 4 + 1).padStart(2, '0')}.png`;
    await page.screenshot({ path: join(out, name), fullPage: true });
    count++;
  }
}
await browser.close();
console.log(`${count} Übersichtsbilder in ${out} (${groups.desktop.length} Desktop, ${groups.handy.length} Handy, ${groups.entwurf.length} Entwürfe)`);
