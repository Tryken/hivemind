// Renders every HTML draft below design/drafts (except the design system in ds/) to a PNG next to it, so the
// design area and tickets show a preview. Runs in CI (update-screenshots), where Linux Playwright is available.
import { readFile, readdir, stat, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, relative, sep } from 'node:path';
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

// Old Claude Design canvas drafts (*.dc.html) need React plus design/drafts/support.js, and they fetch their
// imports (Nav.dc.html …), so the drafts are served over http instead of file://
const require = createRequire(import.meta.url);
const umd = (pkg) => join(dirname(require.resolve(`${pkg}/package.json`)), 'umd', `${pkg}.production.min.js`);
const react = await readFile(umd('react'), 'utf8');
const reactDom = await readFile(umd('react-dom'), 'utf8');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(root + sep) && path !== root) return void res.writeHead(403).end();
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await page.addInitScript(`${react};\n${reactDom};`);
for (const file of await drafts(root)) {
  const stem = file.replace(/\.html$/, '');
  try {
    await page.goto(base + relative(root, file).split(sep).join('/'), { waitUntil: 'networkidle', timeout: 20_000 });
    if (file.endsWith('.dc.html')) await page.waitForSelector('html[data-dc-ready]', { state: 'attached', timeout: 10_000 });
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
server.close();
