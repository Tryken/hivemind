// Renders every HTML draft below design/drafts (except the design system in ds/) to a PNG next to it, so the
// design area and tickets show a preview. Runs in CI (update-screenshots), where Linux Playwright is available.
import { readdir, stat, unlink } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = process.argv[2] ?? join(process.cwd(), '..', '..', 'design', 'drafts');
const MAX = 2_000_000; // DESIGN_MAX_FILE_BYTES

async function drafts(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() && e.name !== 'ds') out.push(...(await drafts(p)));
    else if (e.isFile() && e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
for (const file of await drafts(root)) {
  const stem = file.replace(/\.html$/, '');
  try {
    await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle', timeout: 20_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${stem}.png`, fullPage: true });
    if ((await stat(`${stem}.png`)).size > MAX) {
      await unlink(`${stem}.png`);
      await page.screenshot({ path: `${stem}.jpg`, fullPage: true, type: 'jpeg', quality: 75 });
    }
    console.log(`gerendert: ${relative(root, file)}`);
  } catch (e) {
    console.warn(`nicht gerendert: ${relative(root, file)} (${e instanceof Error ? e.message : e})`);
  }
}
await browser.close();
