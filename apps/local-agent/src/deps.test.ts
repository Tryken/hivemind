import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ExecTimeout, installDeps, INSTALL_ARGS, INSTALL_TIMEOUT_MS, type HashIo } from './deps';

const has =
  (...files: string[]) =>
  (p: string) =>
    files.some((f) => p.replace(/\\/g, '/').endsWith(f));

const LOCK = 'lockfileVersion: 9';
const HASH = createHash('sha256').update(LOCK).digest('hex');

/** in-memory files keyed by basename */
const memIo = (files: Record<string, string>): HashIo & { files: Record<string, string> } => ({
  files,
  read: (p) => files[p.replace(/\\/g, '/').split('/').pop()!] ?? null,
  write: (p, d) => {
    files[p.replace(/\\/g, '/').split('/').pop()!] = d;
  },
});

describe('installDeps', () => {
  it('installs without hash in a fresh worktree, without the electron download, and stores the hash', async () => {
    const run = vi.fn(async () => undefined);
    const io = memIo({ 'pnpm-lock.yaml': LOCK });
    const notes: string[] = [];
    expect(await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t), io)).toBeNull();
    expect(notes).toEqual([
      expect.stringMatching(/^installiert Abhängigkeiten/),
      'Import-Methode: hardlink',
      'Abhängigkeiten installiert',
    ]);
    expect(run).toHaveBeenCalledWith('pnpm', INSTALL_ARGS, expect.objectContaining({ cwd: '/w', shell: false }));
    const env = (run.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env;
    expect(env).toMatchObject({ CI: 'true', ELECTRON_SKIP_BINARY_DOWNLOAD: '1' });
    expect(io.files['.hm-lock-hash']).toBe(HASH);
  });

  it('HIVE-55: passes signal and the 10 minute limit to the install', async () => {
    const run = vi.fn(async () => undefined);
    const c = new AbortController();
    await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', undefined, memIo({ 'pnpm-lock.yaml': LOCK }), c.signal);
    expect(run).toHaveBeenCalledWith(
      'pnpm',
      INSTALL_ARGS,
      expect.objectContaining({ signal: c.signal, timeoutMs: INSTALL_TIMEOUT_MS }),
    );
    expect(INSTALL_TIMEOUT_MS).toBe(5 * 60_000);
  });

  it('HIVE-68: sets hardlink import, closes nothing else, and reports stalls', async () => {
    const run = vi.fn(async (_c: string, _a: string[], o: { onStall?: (l: string) => void }) => o.onStall?.('Progress: 5'));
    const notes: string[] = [];
    await installDeps('/w', run as never, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t), memIo({ 'pnpm-lock.yaml': LOCK }));
    const env = (run.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env;
    expect(env.npm_config_package_import_method).toBe('hardlink');
    expect(notes).toContain('pnpm hängt bei: Progress: 5');
  });

  it('HIVE-68: falls back to copy when hardlink fails', async () => {
    let n = 0;
    const run = vi.fn(async () => {
      if (n++ === 0) throw new Error('EPERM link');
    });
    const notes: string[] = [];
    const io = memIo({ 'pnpm-lock.yaml': LOCK });
    expect(await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t), io)).toBeNull();
    expect(run).toHaveBeenCalledTimes(2);
    const env = (run.mock.calls[1] as unknown as [string, string[], { env: Record<string, string> }])[2].env;
    expect(env.npm_config_package_import_method).toBe('copy');
    expect(notes.some((t) => /zweiter Versuch mit copy/.test(t))).toBe(true);
  });

  it('HIVE-68: a second install waits for the first', async () => {
    let finish: () => void = () => undefined;
    const order: string[] = [];
    const slow = async () => {
      order.push('a-start');
      await new Promise<void>((r) => (finish = r));
      order.push('a-end');
    };
    const fast = async () => void order.push('b-start');
    const notes: string[] = [];
    const a = installDeps('/a', slow, has('pnpm-lock.yaml'), 'linux', undefined, memIo({ 'pnpm-lock.yaml': LOCK }));
    const b = installDeps('/b', fast, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t), memIo({ 'pnpm-lock.yaml': LOCK }));
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(['a-start']);
    expect(notes).toContain('wartet auf anderen Install');
    finish();
    await Promise.all([a, b]);
    expect(order).toEqual(['a-start', 'a-end', 'b-start']);
  });

  it('HIVE-55: a timeout gives a hint, the last 5 lines, no hash, and the run goes on', async () => {
    const io = memIo({ 'pnpm-lock.yaml': LOCK });
    const run = () => Promise.reject(new ExecTimeout('Zeitlimit erreicht', ['l1', 'l2']));
    const notes: string[] = [];
    const r = await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t), io, undefined, 300_000);
    expect(r).toMatch(/5 Minuten.*ohne Install/);
    expect(notes).toEqual(expect.arrayContaining(['pnpm: l1', 'pnpm: l2']));
    expect(io.files['.hm-lock-hash']).toBeUndefined();
  });

  it('HIVE-55: an abort reports the stop and does not store the hash', async () => {
    const io = memIo({ 'pnpm-lock.yaml': LOCK });
    const c = new AbortController();
    const run = async () => {
      c.abort();
      throw new Error('Lauf abgebrochen');
    };
    expect(await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', undefined, io, c.signal)).toMatch(/abgebrochen/);
    expect(io.files['.hm-lock-hash']).toBeUndefined();
  });

  it('uses pnpm.cmd through a shell on Windows', async () => {
    const run = vi.fn(async () => undefined);
    await installDeps('C:\\w', run, has('pnpm-lock.yaml'), 'win32', undefined, memIo({ 'pnpm-lock.yaml': LOCK }));
    expect(run).toHaveBeenCalledWith('pnpm.cmd', INSTALL_ARGS, expect.objectContaining({ shell: true }));
  });

  it('skips the install when the stored hash equals the lockfile hash', async () => {
    const run = vi.fn(async () => undefined);
    const io = memIo({ 'pnpm-lock.yaml': LOCK, '.hm-lock-hash': HASH });
    expect(await installDeps('/w', run, has('pnpm-lock.yaml', 'node_modules'), 'linux', undefined, io)).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('reinstalls with a note and a new hash when the lockfile changed', async () => {
    const run = vi.fn(async () => undefined);
    const io = memIo({ 'pnpm-lock.yaml': LOCK, '.hm-lock-hash': 'old' });
    const notes: string[] = [];
    await installDeps('/w', run, has('pnpm-lock.yaml', 'node_modules'), 'linux', (t) => notes.push(t), io);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notes[0]).toMatch(/Lockfile hat sich geändert/);
    expect(io.files['.hm-lock-hash']).toBe(HASH);
  });

  it('installs when node_modules exists but no hash is stored', async () => {
    const run = vi.fn(async () => undefined);
    const io = memIo({ 'pnpm-lock.yaml': LOCK });
    await installDeps('/w', run, has('pnpm-lock.yaml', 'node_modules'), 'linux', undefined, io);
    expect(run).toHaveBeenCalledTimes(1);
    expect(io.files['.hm-lock-hash']).toBe(HASH);
  });

  it('does nothing without a pnpm-lock.yaml', async () => {
    const run = vi.fn(async () => undefined);
    expect(await installDeps('/w', run, has('package.json'), 'linux', undefined, memIo({}))).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('reports failures without throwing and keeps the old hash', async () => {
    const io = memIo({ 'pnpm-lock.yaml': LOCK, '.hm-lock-hash': 'old' });
    const ex = has('pnpm-lock.yaml', 'node_modules');
    expect(await installDeps('/w', () => Promise.reject(new Error('offline')), ex, 'linux', undefined, io)).toMatch(
      /fehlgeschlagen.*: offline/,
    );
    expect(await installDeps('/w', () => Promise.reject('kaputt'), ex, 'linux', undefined, io)).toMatch(/kaputt/);
    expect(io.files['.hm-lock-hash']).toBe('old');
  });

  it('ignores a failing hash write', async () => {
    const io: HashIo = {
      read: (p) => (p.endsWith('pnpm-lock.yaml') ? LOCK : null),
      write: () => {
        throw new Error('read-only');
      },
    };
    expect(await installDeps('/w', async () => undefined, has('pnpm-lock.yaml'), 'linux', undefined, io)).toBeNull();
  });
});
