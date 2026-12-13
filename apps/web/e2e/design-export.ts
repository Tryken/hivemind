import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

/**
 * HIVE-35: Rendert die Entwürfe aus design/drafts/*.dc.html (ohne support.js, {{theme}} ersetzt)
 * als Referenzbilder nach e2e/__design__/. Start: pnpm --filter @ab/web e2e:design
 */
const here = dirname(fileURLToPath(import.meta.url));
const draftsDir = resolve(here, '../../../design/drafts');
const outDir = join(here, '__design__');

const pages: Record<string, string> = {
  login: 'Login',
  board: 'Main',
  settings: 'Settings',
};
const mime: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
};

const browser = await chromium.launch();
for (const theme of ['light', 'dark'] as const) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'de-DE' });
  const page = await context.newPage();
  await page.route('http://draft.local/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('support.js')) return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    try {
      let body = await readFile(join(draftsDir, path), 'utf8');
      if (path.endsWith('.dc.html')) body = body.replaceAll('{{theme}}', theme);
      return route.fulfill({ status: 200, contentType: mime[extname(path)] ?? 'text/plain', body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  for (const [name, file] of Object.entries(pages)) {
    await page.goto(`http://draft.local/${file}.dc.html`);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: join(outDir, `${name}-${theme}.png`), fullPage: true, animations: 'disabled' });
  }
  await context.close();
}
await browser.close();
