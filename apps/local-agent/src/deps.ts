import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type Exec = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; shell: boolean },
) => Promise<void>;

/** file access for the lockfile and the stored hash; injectable for tests */
export interface HashIo {
  read: (path: string) => string | null;
  write: (path: string, data: string) => void;
}

const fileIo: HashIo = {
  read: (p) => {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  },
  write: (p, data) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, data);
  },
};

// generous timeout: a first install can take several minutes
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
export const HASH_FILE = join('node_modules', '.hm-lock-hash');

/**
 * Makes sure the worktree's dependencies match its pnpm-lock.yaml, before the agent starts (so it does not
 * spend turns on it). Install runs when node_modules is missing or the SHA-256 of the lockfile differs from the
 * hash stored after the last successful install (node_modules/.hm-lock-hash), e.g. after merging origin/dev.
 * pnpm hard-links from its store, so this is fast after the first time.
 * Electron's binary is skipped: agents cannot launch the app, and the Windows build runs in CI.
 * Never throws: on failure the hash is not written (the next run retries) and the reason is returned.
 */
export async function installDeps(
  dir: string,
  run: Exec = exec,
  exists: (p: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
  note: (text: string) => void = () => undefined,
  io: HashIo = fileIo,
): Promise<string | null> {
  const lockPath = join(dir, 'pnpm-lock.yaml');
  if (!exists(lockPath)) return null;
  const lock = io.read(lockPath);
  const hash = createHash('sha256')
    .update(lock ?? '')
    .digest('hex');
  const hashPath = join(dir, HASH_FILE);
  const hasModules = exists(join(dir, 'node_modules'));
  const stored = hasModules ? io.read(hashPath)?.trim() : undefined;
  if (hasModules && stored === hash) return null;
  note(
    hasModules
      ? 'Abhängigkeiten werden installiert, Lockfile hat sich geändert'
      : 'installiert Abhängigkeiten (pnpm install), das kann beim ersten Mal ein paar Minuten dauern',
  );
  const win = platform === 'win32';
  try {
    await run(win ? 'pnpm.cmd' : 'pnpm', INSTALL_ARGS, {
      cwd: dir,
      // static arguments only; Node needs a shell to start .cmd files on Windows
      shell: win,
      env: { ...process.env, CI: 'true', ELECTRON_SKIP_BINARY_DOWNLOAD: '1' },
    });
  } catch (e) {
    return `pnpm install im Arbeitsordner fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`;
  }
  try {
    io.write(hashPath, hash);
  } catch {
    // not fatal: the next run just installs again
  }
  note('Abhängigkeiten installiert');
  return null;
}
