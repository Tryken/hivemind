import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DepsIo {
  readFile: (path: string) => Promise<Buffer>;
  writeFile: (path: string, data: string) => Promise<void>;
  mkdir: (path: string) => Promise<void>;
  /** runs `pnpm install` in dir, rejects on failure; no timeout (can take minutes) */
  pnpmInstall: (dir: string) => Promise<void>;
}

export const defaultIo: DepsIo = {
  readFile: (p) => readFile(p),
  writeFile: (p, d) => writeFile(p, d),
  mkdir: async (p) => void (await mkdir(p, { recursive: true })),
  pnpmInstall: (dir) =>
    new Promise((resolve, reject) => {
      execFile(
        'pnpm',
        ['install'],
        { cwd: dir, windowsHide: true, shell: process.platform === 'win32', maxBuffer: 50 * 1024 * 1024 },
        (err, _out, stderr) => {
          if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
          else resolve();
        },
      );
    }),
};

const missing = (e: unknown): boolean => (e as { code?: string }).code === 'ENOENT';

/**
 * Installs dependencies when the SHA-256 of pnpm-lock.yaml differs from the one stored in
 * node_modules/.hm-lock-hash (or none is stored). The hash is written only after a successful install.
 * Install errors propagate to the caller, which only warns.
 */
export async function installDeps(
  worktreeDir: string,
  log: (message: string) => Promise<void>,
  io: DepsIo = defaultIo,
): Promise<void> {
  let lock: Buffer;
  try {
    lock = await io.readFile(join(worktreeDir, 'pnpm-lock.yaml'));
  } catch (e) {
    if (missing(e)) return;
    throw e;
  }
  const hash = createHash('sha256').update(lock).digest('hex');
  const hashFile = join(worktreeDir, 'node_modules', '.hm-lock-hash');
  const stored = await io.readFile(hashFile).then(
    (b) => b.toString().trim(),
    () => '',
  );
  if (stored === hash) return;
  await log('Abhängigkeiten werden installiert, Lockfile hat sich geändert');
  await io.pnpmInstall(worktreeDir);
  await io.mkdir(join(worktreeDir, 'node_modules'));
  await io.writeFile(hashFile, hash);
}
