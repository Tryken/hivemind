import { spawnSync } from 'node:child_process';
import { parseShotArgs } from './shot-args.ts';

/**
 * HIVE-113: `pnpm --filter @ab/web shot <seite> [--viewport handy|desktop] [--zustand leer|fehler|laden]`
 * writes .shots/<name>.png with the mock data of the visual tests. Validates first, then hands over to Playwright.
 */
const argv = process.argv.slice(2);
const parsed = parseShotArgs(argv);
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(1);
}
const r = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'playwright.shot.config.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, SHOT_ARGS: JSON.stringify(argv) },
});
process.exit(r.status ?? 1);
