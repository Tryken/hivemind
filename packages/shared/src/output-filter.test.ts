import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { echoCommand, FILTER_SCRIPT, isInstallCommand, isNoisy, isPlainInstall, serializeTurbo, wrapCommand } from './output-filter';

describe('install helpers (HIVE-82)', () => {
  it('detects install commands without shell operators', () => {
    for (const c of ['pnpm install', 'pnpm i', 'pnpm add zod', 'pnpm --filter @ab/web add x', 'pnpm install --filter @ab/shared...'])
      expect(isInstallCommand(c), c).toBe(true);
    for (const c of ['pnpm test', 'pnpm install && pnpm test', 'echo pnpm install', 'pnpm install | cat']) expect(isInstallCommand(c), c).toBe(false);
  });

  it('knows plain installs', () => {
    expect(isPlainInstall('pnpm install --frozen-lockfile')).toBe(true);
    expect(isPlainInstall('pnpm i --filter @ab/shared...')).toBe(true);
    expect(isPlainInstall('pnpm -F x install')).toBe(true);
    expect(isPlainInstall('pnpm add zod')).toBe(false);
    expect(isPlainInstall('pnpm install zod')).toBe(false);
    expect(isPlainInstall('pnpm install --no-frozen-lockfile')).toBe(false);
    expect(isPlainInstall('npm install')).toBe(false);
  });

  it('echoCommand prints the text and exits with the code', () => {
    const out = spawnSync(echoCommand('Grüße', 3), { shell: true, encoding: 'utf8' });
    expect(out.stdout.trim()).toBe('Grüße');
    expect(out.status).toBe(3);
  });
});

const script = join(mkdtempSync(join(tmpdir(), 'hm-filter-')), 'filter.cjs');
writeFileSync(script, FILTER_SCRIPT);
/** runs a node script through the filter, like the agent's Bash tool would (a file, so no shell quoting on Windows) */
let n = 0;
const run = (js: string) => {
  const file = join(dirname(script), `child-${n++}.cjs`);
  writeFileSync(file, js);
  const cmd = `node "${file}"`;
  const r = spawnSync('node', [script, Buffer.from(cmd).toString('base64')], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
};

describe('serializeTurbo (HIVE-54)', () => {
  it('adds --concurrency=1 to root turbo scripts only', () => {
    expect(serializeTurbo('pnpm test:cov')).toBe('pnpm test:cov --concurrency=1');
    expect(serializeTurbo(' pnpm run typecheck ')).toBe('pnpm run typecheck --concurrency=1');
    expect(serializeTurbo('pnpm build')).toBe('pnpm build --concurrency=1');
    for (const c of ['pnpm --filter @ab/server test', 'pnpm lint', 'pnpm test --concurrency=2', 'git status', 'pnpm testing'])
      expect(serializeTurbo(c), c).toBe(c);
  });
});

describe('output filter', () => {
  it('knows which commands are noisy', () => {
    for (const c of ['pnpm test', 'pnpm --filter @ab/server test src/x.test.ts', 'pnpm -F web lint', 'pnpm run typecheck', 'pnpm test:cov', 'pnpm i', 'pnpm install', 'pnpm add zod', 'pnpm build', 'pnpm exec vitest run', '  pnpm -r test  '])
      expect(isNoisy(c), c).toBe(true);
    for (const c of ['git status', 'pnpm dev', 'pnpm exec node x', 'pnpm testing', 'npm test'])
      expect(isNoisy(c), c).toBe(false);
    expect(wrapCommand('pnpm test', 'C:\\Users\\a\\f.cjs')).toBe(`node 'C:/Users/a/f.cjs' ${Buffer.from('pnpm test').toString('base64')}`);
  });

  it('shows only the summary of a green run and keeps the exit code', () => {
    const noise = Array.from({ length: 500 }, (_, i) => `✓ test ${i} passed`).join('\\n');
    const { code, out } = run(`console.log("${noise}"); console.log(" Test Files  12 passed (12)"); console.log("      Tests  201 passed (201)")`);
    expect(code).toBe(0);
    expect(out).toMatch(/^✓ node .* ok/);
    expect(out).toContain('Tests  201 passed');
    expect(out).toContain('Test Files  12 passed');
    expect(out).not.toContain('test 42 passed');
    expect(out).toMatch(/Ausgabe gekürzt von \d+ Zeilen/);
  });

  it('keeps failures with context and the location, drops the noise', () => {
    const lines = [
      ...Array.from({ length: 300 }, (_, i) => `ok line ${i}`),
      ' FAIL  src/permissions.test.ts > denies chained commands',
      'AssertionError: expected allow to equal deny',
      '- Expected',
      '+ Received',
      ' ❯ src/permissions.test.ts:42:7',
      ...Array.from({ length: 300 }, (_, i) => `more ok ${i}`),
      '      Tests  1 failed | 200 passed (201)',
    ];
    const { code, out } = run(`console.log(${JSON.stringify(lines.join('\n'))}); console.error("\\u001b[31mred\\u001b[0m"); process.exit(1)`);
    expect(code).toBe(1);
    expect(out).toContain('fehlgeschlagen (Exit-Code 1)');
    expect(out).toContain('FAIL  src/permissions.test.ts > denies chained commands');
    expect(out).toContain('AssertionError');
    expect(out).toContain('src/permissions.test.ts:42:7');
    expect(out).toContain('Tests  1 failed');
    expect(out).not.toContain('ok line 100');
    expect(out).not.toContain('\u001b[31m');
    expect(out.split('\n').length).toBeLessThan(40);
  });

  it('falls back to the tail when a failure has no recognizable lines, and caps very long output', () => {
    const quiet = run(`console.log("a\\nb\\nc\\nd"); process.exit(3)`);
    expect(quiet.code).toBe(3);
    expect(quiet.out).toContain('d');
    const many = Array.from({ length: 400 }, (_, i) => `Error: boom ${i}`).join('\n');
    const big = run(`console.log(${JSON.stringify(many)}); process.exit(2)`);
    expect(big.out).toContain('Zeilen ausgelassen');
    expect(big.out.split('\n').length).toBeLessThan(170);
    const long = run(`console.log("Error: " + "x".repeat(1000)); process.exit(1)`);
    expect(long.out).toContain('…');
  });

  it('pnpm verify keeps every error line and writes the full log (HIVE-160)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hm-verify-'));
    const many = [
      ...Array.from({ length: 400 }, (_, i) => `Error: boom ${i}`),
      ...Array.from({ length: 300 }, (_, i) => `quiet ${i}`),
    ].join('\n');
    writeFileSync(join(dir, 'x.cjs'), `console.log(${JSON.stringify(many)}); process.exit(1)`);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'v', scripts: { verify: 'node x.cjs' } }));
    const r = spawnSync('node', [script, Buffer.from('pnpm verify').toString('base64')], { encoding: 'utf8', cwd: dir });
    expect(r.status).not.toBe(0);
    for (const i of [0, 150, 399]) expect(r.stdout).toContain(`Error: boom ${i}`);
    expect(r.stdout).not.toContain('Zeilen ausgelassen');
    expect(r.stdout).not.toContain('quiet 250');
    expect(r.stdout).toContain('.hivemind/verify.log');
    expect(readFileSync(join(dir, '.hivemind', 'verify.log'), 'utf8')).toContain('quiet 250');
  }, 60_000);

  it('reports a command that cannot start', () => {
    const r = spawnSync('node', [script, Buffer.from('definitely-not-a-command-xyz').toString('base64')], { encoding: 'utf8' });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('fehlgeschlagen');
  });
});
