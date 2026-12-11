import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { osKill } from './reaper';

export type Exec = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; shell: boolean; signal?: AbortSignal; timeoutMs?: number },
) => Promise<void>;

/** HIVE-55: `pnpm install` in the setup gets this long, then the run continues without it */
export const INSTALL_TIMEOUT_MS = 10 * 60_000;

/** Thrown by the default exec when the time limit hit. */
export class ExecTimeout extends Error {}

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

/* v8 ignore start -- thin OS adapter; installDeps is tested with a fake Exec */
// on abort or timeout the whole process tree dies (pnpm.cmd runs through a shell on Windows)
const exec: Exec = (cmd, args, { signal, timeoutMs, ...opts }) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Lauf abgebrochen'));
    let timedOut = false;
    const kill = osKill();
    const child = execFile(
      cmd,
      args,
      { ...opts, windowsHide: true, maxBuffer: 20 * 1024 * 1024 },
      (err, _out, stderr) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (timedOut) reject(new ExecTimeout('Zeitlimit erreicht'));
        else if (signal?.aborted) reject(new Error('Lauf abgebrochen'));
        else if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
        else resolve();
      },
    );
    const onAbort = () => void (child.pid && kill(child.pid));
    const timer = setTimeout(() => {
      timedOut = true;
      onAbort();
    }, timeoutMs ?? INSTALL_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
/* v8 ignore stop */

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
  signal?: AbortSignal,
  timeoutMs: number = INSTALL_TIMEOUT_MS,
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
      signal,
      timeoutMs,
    });
  } catch (e) {
    if (signal?.aborted) return 'pnpm install abgebrochen, der Lauf wurde gestoppt';
    if (e instanceof ExecTimeout)
      return `pnpm install nach ${Math.round(timeoutMs / 60_000)} Minuten abgebrochen (Zeitlimit), der Lauf geht ohne Install weiter`;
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
