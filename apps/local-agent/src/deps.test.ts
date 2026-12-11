import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultIo, installDeps, type DepsIo } from './deps';

const LOCK = 'lockfileVersion: 9';
const HASH = createHash('sha256').update(LOCK).digest('hex');

describe('installDeps', () => {
  let dir: string;
  let files: Record<string, string>;
  let io: DepsIo & { pnpmInstall: ReturnType<typeof vi.fn> };
  const log = vi.fn(async () => undefined);
  const lockPath = () => join(dir, 'pnpm-lock.yaml');
  const hashPath = () => join(dir, 'node_modules', '.hm-lock-hash');

  beforeEach(() => {
    dir = '/wt';
    files = { [join(dir, 'pnpm-lock.yaml')]: LOCK };
    log.mockClear();
    io = {
      readFile: async (p) => {
        if (!(p in files)) throw Object.assign(new Error('nope'), { code: 'ENOENT' });
        return Buffer.from(files[p]!);
      },
      writeFile: async (p, d) => void (files[p] = d),
      mkdir: async () => undefined,
      pnpmInstall: vi.fn(async () => undefined),
    };
  });

  it('skips when hash is equal', async () => {
    files[hashPath()] = HASH;
    await installDeps(dir, log, io);
    expect(io.pnpmInstall).not.toHaveBeenCalled();
  });

  it('installs and stores the new hash when it differs', async () => {
    files[hashPath()] = 'old';
    await installDeps(dir, log, io);
    expect(io.pnpmInstall).toHaveBeenCalledWith(dir);
    expect(log).toHaveBeenCalledOnce();
    expect(files[hashPath()]).toBe(HASH);
  });

  it('installs when no hash is stored', async () => {
    await installDeps(dir, log, io);
    expect(io.pnpmInstall).toHaveBeenCalledOnce();
    expect(files[hashPath()]).toBe(HASH);
  });

  it('does not store the hash when the install fails', async () => {
    io.pnpmInstall.mockRejectedValue(new Error('fail'));
    await expect(installDeps(dir, log, io)).rejects.toThrow('fail');
    expect(files[hashPath()]).toBeUndefined();
  });

  it('does nothing without a lockfile', async () => {
    delete files[lockPath()];
    await installDeps(dir, log, io);
    expect(io.pnpmInstall).not.toHaveBeenCalled();
  });

  it('rethrows other read errors', async () => {
    io.readFile = async () => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    await expect(installDeps(dir, log, io)).rejects.toThrow('denied');
  });
});

describe('defaultIo', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'hm-deps-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('writes files below a created folder', async () => {
    const sub = join(dir, 'node_modules');
    await defaultIo.mkdir(sub);
    await defaultIo.writeFile(join(sub, 'x'), 'y');
    expect((await defaultIo.readFile(join(sub, 'x'))).toString()).toBe('y');
    expect(await readFile(join(sub, 'x'), 'utf8')).toBe('y');
  });

  it('pnpmInstall rejects in a folder without package.json or pnpm', async () => {
    await writeFile(join(dir, 'package.json'), '{ invalid');
    await expect(defaultIo.pnpmInstall(dir)).rejects.toThrow();
  });
});
