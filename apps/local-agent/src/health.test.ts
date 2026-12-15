import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PrerequisiteResult } from '@ab/shared';
import { dirSize, measureHealth, toChecks } from './health';
import { worktreePath } from './git';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'hm-health-'));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const file = (p: string, bytes: number) => {
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, Buffer.alloc(bytes));
};

describe('dirSize', () => {
  it('sums files and does not follow a junction', () => {
    const big = join(tmp, 'big');
    file(join(big, 'a.bin'), 5000);
    const wt = join(tmp, 'wt');
    file(join(wt, 'x.txt'), 100);
    symlinkSync(big, join(wt, 'node_modules'), 'junction'); // real junction on Windows, symlink elsewhere
    return dirSize(wt).then((n) => expect(n).toBe(100));
  });

  it('is 0 for a missing path', async () => {
    expect(await dirSize(join(tmp, 'nope'))).toBe(0);
  });
});

describe('measureHealth', () => {
  it('counts worktrees, cache generations and the newest finished one', async () => {
    const repo = join(tmp, 'repo');
    const root = join(worktreePath(repo, 'x'), '..');
    file(join(root, 'HIVE-1', 'a'), 10);
    file(join(root, 'HIVE-2', 'a'), 20);
    file(join(root, '_deps', 'k1', '.hm-ready'), 0);
    file(join(root, '_deps', 'k1', 'm.bin'), 40);
    const h = await measureHealth([repo], null, [], {
      freeSpace: async () => ({ freeBytes: 5, totalBytes: 50 }),
      now: () => new Date('2026-01-01T00:00:00Z'),
    });
    expect(h.worktrees).toEqual({ count: 2, bytes: 30 });
    expect(h.caches).toEqual({ generations: 1, bytes: 40, newestComplete: true });
    expect(h.disk.freeBytes).toBe(5);
    expect(h.measuredAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('toChecks', () => {
  it('maps statuses and drops repo paths', () => {
    const r: PrerequisiteResult[] = [
      { id: 'git', label: 'Git', status: 'ok', version: '2.47.1' },
      { id: 'codegraph', label: 'CodeGraph', status: 'missing', hint: 'h', installCommand: 'c' },
      { id: 'pnpm', label: 'pnpm', status: 'error', hint: 'h' },
      { id: 'claude-login', label: 'Claude-Login', status: 'missing', hint: 'h', installCommand: 'c' },
      { id: 'repo-path', label: 'Repo-Pfad', status: 'ok', detail: '/x' },
    ];
    expect(toChecks(r).map((c) => [c.id, c.status, c.text])).toEqual([
      ['git', 'ok', '2.47.1'],
      ['codegraph', 'bad', 'Nicht gefunden'],
      ['pnpm', 'unknown', 'Nicht prüfbar'],
      ['claude', 'bad', 'Nicht angemeldet'],
    ]);
  });
});
