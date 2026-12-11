import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type Exec = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; shell: boolean },
) => Promise<void>;

const exec: Exec = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { ...opts, windowsHide: true, timeout: 15 * 60_000, maxBuffer: 20 * 1024 * 1024 },
      (err, _out, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
        else resolve();
      },
    );
  });

export const INSTALL_ARGS = ['install', '--frozen-lockfile', '--prefer-offline'];

/**
 * A fresh ticket worktree has no node_modules. Install once before the agent starts, so it does not spend
 * turns (and minutes of tokens) on it. pnpm hard-links from its store, so this is fast after the first time.
 * Electron's binary is skipped: agents cannot launch the app, and the Windows build runs in CI.
 * Never throws: on failure the agent may still run `pnpm install` itself; the reason is returned.
 */
export async function installDeps(
  dir: string,
  run: Exec = exec,
  exists: (p: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
  note: (text: string) => void = () => undefined,
): Promise<string | null> {
  if (!exists(join(dir, 'pnpm-lock.yaml')) || exists(join(dir, 'node_modules'))) return null;
  note('installiert Abhängigkeiten (pnpm install), das kann beim ersten Mal ein paar Minuten dauern');
  const win = platform === 'win32';
  try {
    await run(win ? 'pnpm.cmd' : 'pnpm', INSTALL_ARGS, {
      cwd: dir,
      // static arguments only; Node needs a shell to start .cmd files on Windows
      shell: win,
      env: { ...process.env, CI: 'true', ELECTRON_SKIP_BINARY_DOWNLOAD: '1' },
    });
    note('Abhängigkeiten installiert');
    return null;
  } catch (e) {
    return `pnpm install im Arbeitsordner fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`;
  }
}
