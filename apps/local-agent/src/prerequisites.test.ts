import { describe, expect, it } from 'vitest';

import {
  checkPrerequisites,
  parseVersion,
  runCommand,
  trayTooltip,
  unmetCount,
  type RunFn,
} from './prerequisites';

describe('parseVersion', () => {
  it('extracts the version from typical outputs', () => {
    expect(parseVersion('git version 2.45.1.windows.1\n')).toBe('2.45.1');
    expect(parseVersion('v22.3.0\n')).toBe('22.3.0');
    expect(parseVersion('9.15.0')).toBe('9.15.0');
    expect(parseVersion('2.0.1 (Claude Code)')).toBe('2.0.1');
    expect(parseVersion('1.0.0-beta.2\nmore')).toBe('1.0.0-beta.2');
  });
  it('extracts the version from further tool outputs', () => {
    expect(parseVersion('gh version 2.63.2 (2024-12-05)\nhttps://github.com/cli/cli')).toBe('2.63.2');
    expect(parseVersion('codegraph 0.4.1\n')).toBe('0.4.1');
    expect(parseVersion('10.2\n')).toBe('10.2');
  });
  it('falls back to the first line, cut short', () => {
    expect(parseVersion('\nhello\nworld')).toBe('hello');
    expect(parseVersion('x'.repeat(100))).toHaveLength(40);
  });
  it('returns undefined for empty output', () => {
    expect(parseVersion('  \n')).toBeUndefined();
  });
});

const okRun: RunFn = async (cmd) => ({ ok: true, stdout: cmd.startsWith('git') ? 'git version 2.45.1' : '1.2.3' });
const base = { run: okRun, exists: async () => true, isDir: async () => true, home: '/home/u', platform: 'win32' as const };

describe('checkPrerequisites', () => {
  it('reports versions when everything exists', async () => {
    const r = await checkPrerequisites(['/work/a', '/work/a', '/work/b'], base);
    expect(r.map((x) => x.id)).toEqual(['git', 'node', 'pnpm', 'gh', 'codegraph', 'claude-login', 'repo-path', 'repo-path']);
    expect(r.every((x) => x.status === 'ok')).toBe(true);
    expect(r[0]!.version).toBe('2.45.1');
    expect(unmetCount(r)).toBe(0);
  });

  it('uses .cmd shims on Windows only and passes only constant args', async () => {
    const calls: string[][] = [];
    const run: RunFn = async (c, a) => (calls.push([c, ...a]), { ok: true, stdout: '1.0.0' });
    await checkPrerequisites([], { ...base, run });
    expect(calls.map((c) => c[0])).toEqual(['git', 'node', 'pnpm.cmd', 'gh', 'codegraph.cmd', 'claude.cmd']);
    calls.length = 0;
    await checkPrerequisites([], { ...base, run, platform: 'linux' });
    expect(calls.map((c) => c[0])).toContain('pnpm');
    expect(calls.every((c) => c[1] === '--version')).toBe(true);
  });

  it('marks missing tools with hint and install command', async () => {
    const run: RunFn = async (c) => (c === 'node' ? { ok: false, reason: 'missing' } : { ok: true, stdout: '1.0.0' });
    const r = await checkPrerequisites([], { ...base, run });
    const node = r.find((x) => x.id === 'node')!;
    expect(node.status).toBe('missing');
    expect(node.installCommand).toContain('winget');
    expect(unmetCount(r)).toBe(1);
  });

  it('flags a missing gh with a hint and install command', async () => {
    const run: RunFn = async (c) => (c === 'gh' ? { ok: false, reason: 'missing' } : { ok: true, stdout: '1.0.0' });
    const r = await checkPrerequisites([], { ...base, run });
    const gh = r.find((x) => x.id === 'gh')!;
    expect(gh).toMatchObject({ status: 'missing', label: 'GitHub CLI' });
    expect(gh.hint).toContain('gh fehlt');
    expect(gh.installCommand).toBe('winget install GitHub.cli');
    expect(unmetCount(r)).toBe(1);
  });

  it('parses the gh version from its real output', async () => {
    const run: RunFn = async (c) =>
      c === 'gh'
        ? { ok: true, stdout: 'gh version 2.63.2 (2024-12-05)\nhttps://github.com/cli/cli/releases/tag/v2.63.2\n' }
        : { ok: true, stdout: '1.0.0' };
    const r = await checkPrerequisites([], { ...base, run });
    expect(r.find((x) => x.id === 'gh')!.version).toBe('2.63.2');
  });

  it('gives every missing tool a hint and install command', async () => {
    const run: RunFn = async () => ({ ok: false, reason: 'missing' });
    const r = await checkPrerequisites([], { ...base, run });
    for (const id of ['git', 'node', 'pnpm', 'gh', 'codegraph']) {
      const x = r.find((e) => e.id === id)!;
      expect(x.status).toBe('missing');
      expect(x.hint).toBeTruthy();
      expect(x.installCommand).toBeTruthy();
    }
  });

  it('reports a timeout as error without install command', async () => {
    const run: RunFn = async () => ({ ok: false, reason: 'timeout' });
    const r = await checkPrerequisites([], { ...base, run });
    expect(r[0]).toMatchObject({ status: 'error' });
    expect(r[0]!.hint).toContain('5 Sekunden');
    expect(r[0]!.installCommand).toBeUndefined();
  });

  it('reports a failed command as error', async () => {
    const run: RunFn = async () => ({ ok: false, reason: 'failed' });
    const r = await checkPrerequisites([], { ...base, run });
    expect(r[0]!.hint).toContain('fehlgeschlagen');
  });

  it('flags a missing login folder but keeps the claude version', async () => {
    const r = await checkPrerequisites([], { ...base, exists: async () => false });
    expect(r.find((x) => x.id === 'claude-login')).toMatchObject({ status: 'missing', version: '1.2.3' });
  });

  it('flags missing claude command', async () => {
    const run: RunFn = async (c) => (c.startsWith('claude') ? { ok: false, reason: 'missing' } : { ok: true, stdout: '1.0.0' });
    const r = await checkPrerequisites([], { ...base, run });
    expect(r.find((x) => x.id === 'claude-login')!.installCommand).toContain('claude-code');
  });

  it('flags missing repo paths', async () => {
    const r = await checkPrerequisites(['/gone'], { ...base, isDir: async () => false });
    expect(r.find((x) => x.id === 'repo-path')).toMatchObject({ status: 'missing', detail: '/gone' });
  });
});

describe('runCommand (real process)', () => {
  it('runs node --version', async () => {
    const r = await runCommand('node', ['--version'], 5000);
    expect(r.ok).toBe(true);
  });
  it('reports a missing command', async () => {
    const r = await runCommand('hivemind-does-not-exist-xyz', ['--version'], 5000);
    expect(r).toEqual({ ok: false, reason: 'missing' });
  });
  it('reports a timeout', async () => {
    const r = await runCommand('node', ['-e', 'setTimeout(function(){},5000)'], 200);
    expect(r).toEqual({ ok: false, reason: 'timeout' });
  });
  it('reports a failing command', async () => {
    const r = await runCommand('node', ['-e', 'process.exit(3)'], 5000);
    expect(r).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('trayTooltip', () => {
  it('appends the count', () => {
    expect(trayTooltip('Hivemind', 0)).toBe('Hivemind');
    expect(trayTooltip('Hivemind', 1)).toBe('Hivemind · 1 Voraussetzung fehlt');
    expect(trayTooltip('Hivemind', 3)).toBe('Hivemind · 3 Voraussetzungen fehlen');
  });
});
