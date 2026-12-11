import { describe, expect, it, vi } from 'vitest';
import { installDeps, INSTALL_ARGS } from './deps';

const has =
  (...files: string[]) =>
  (p: string) =>
    files.some((f) => p.replace(/\\/g, '/').endsWith(f));

describe('installDeps', () => {
  it('installs once in a fresh pnpm worktree, without the electron download', async () => {
    const run = vi.fn(async () => undefined);
    const notes: string[] = [];
    expect(await installDeps('/w', run, has('pnpm-lock.yaml'), 'linux', (t) => notes.push(t))).toBeNull();
    expect(notes).toEqual([expect.stringMatching(/^installiert Abhängigkeiten/), 'Abhängigkeiten installiert']);
    expect(run).toHaveBeenCalledWith('pnpm', INSTALL_ARGS, expect.objectContaining({ cwd: '/w', shell: false }));
    const env = (run.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env;
    expect(env).toMatchObject({ CI: 'true', ELECTRON_SKIP_BINARY_DOWNLOAD: '1' });
  });

  it('uses pnpm.cmd through a shell on Windows', async () => {
    const run = vi.fn(async () => undefined);
    await installDeps('C:\\w', run, has('pnpm-lock.yaml'), 'win32');
    expect(run).toHaveBeenCalledWith('pnpm.cmd', INSTALL_ARGS, expect.objectContaining({ shell: true }));
  });

  it('skips non-pnpm projects and worktrees that already have node_modules', async () => {
    const run = vi.fn(async () => undefined);
    expect(await installDeps('/w', run, has('package.json'))).toBeNull();
    expect(await installDeps('/w', run, has('pnpm-lock.yaml', 'node_modules'))).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('reports failures instead of throwing', async () => {
    expect(await installDeps('/w', () => Promise.reject(new Error('offline')), has('pnpm-lock.yaml'))).toMatch(
      /fehlgeschlagen: offline/,
    );
    expect(await installDeps('/w', () => Promise.reject('kaputt'), has('pnpm-lock.yaml'))).toMatch(/kaputt/);
  });
});
