import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { tagGroups } from './release-git';

const dir = mkdtempSync(join(tmpdir(), 'rel-git-'));
const git = (args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
const commit = (msg: string, file: string) => {
  writeFileSync(join(dir, file), msg);
  git(['add', '.']);
  git(['commit', '-m', msg]);
};

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('tagGroups (git fixture)', () => {
  it('collects ticket keys between tags', () => {
    git(['init', '-q']);
    commit('HIVE-1: erste Funktion', 'a');
    git(['tag', 'v0.1.0-dev.1']);
    commit('Merge branch HIVE-2-fix und HIVE-3', 'b');
    commit('ohne Key', 'c');
    commit('HIVE-2: nochmal', 'd');
    git(['tag', 'v0.1.0-dev.2']);
    const g = tagGroups(git, 'HIVE');
    expect(g).toEqual([
      { tag: 'v0.1.0-dev.1', keys: ['HIVE-1'] },
      { tag: 'v0.1.0-dev.2', keys: ['HIVE-2', 'HIVE-3'] },
    ]);
  });
});
