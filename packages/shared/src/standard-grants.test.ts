import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, type PermissionContext } from './permissions';
import { STANDARD_GRANT_GROUPS } from './standard-grants';

const base: PermissionContext = { root: '/w', role: 'developer', tools: ['Bash'], commands: [], path: posix, baseBranch: 'dev', pushTarget: 'HIVE-1-x' };
const D = 'apps/web/e2e/__screenshots__/linux/';
const allow = { behavior: 'allow' };
const roles = ['developer', 'reviewer', 'designer'] as const;

describe('HIVE-229: Standard-Freigaben', () => {
  for (const role of roles) {
    it(`${role}: read commands and CI reads run without a request`, () => {
      const ctx = { ...base, role };
      for (const c of [
        'git status',
        'git status --short',
        'git log',
        'git log --oneline -5',
        'git log dev..HEAD --stat',
        'git show HEAD',
        'git show HEAD:apps/web/src/App.tsx',
        'git ls-tree -r HEAD apps/web',
        'git diff',
        'git diff dev...HEAD --stat',
        'git diff HEAD~1 -- packages/shared/src/permissions.ts',
        'gh run list',
        'gh run list --limit 5',
        'gh run view 123456789',
        'gh run view 123456789 --log-failed',
      ])
        expect(checkCommand(ctx, c), c).toEqual(allow);
    });

    it(`${role}: several screenshot paths in one conflict command`, () => {
      const ctx = { ...base, role };
      const four = ['a', 'b', 'c', 'd'].map((n) => `${D}${n}.png`).join(' ');
      expect(checkCommand(ctx, `git checkout --ours ${four}`)).toEqual(allow);
      expect(checkCommand(ctx, `git checkout --theirs -- ${four}`)).toEqual(allow);
      expect(checkCommand(ctx, `git add ${four}`)).toEqual(allow);
    });
  }

  it('the consultant gets none of it', () => {
    const ctx = { ...base, role: 'consultant' as const };
    expect(checkCommand(ctx, 'git show HEAD').behavior).toBe('deny');
    expect(checkCommand(ctx, 'gh run view 1').behavior).toBe('deny');
  });

  it('checks every path, not only the first', () => {
    expect(checkCommand(base, `git checkout --ours ${D}a.png apps/server/src/a.ts`).behavior).toBe('deny');
    expect(checkCommand(base, `git add ${D}a.png ${D}../../x.ts`).behavior).toBe('deny');
    expect(checkCommand(base, `git add ${D}a.png ${D}b*.png`).behavior).toBe('deny');
    expect(checkCommand(base, `git add ${D}a.png -A`).behavior).toBe('deny');
  });

  it('git checkout outside the screenshot folder still asks', () => {
    expect(checkCommand(base, 'git checkout main').behavior).toBe('deny');
    expect(checkCommand(base, 'git checkout -- apps/server/src/a.ts').behavior).toBe('deny');
    expect(checkCommand(base, 'git checkout --ours apps/web/src/a.ts').behavior).toBe('deny');
  });

  it('rejects traversal, special characters and writing flags in reads', () => {
    for (const c of [
      'git show ../secret',
      'git diff HEAD -- apps/../../x',
      'git show /etc/passwd',
      'git diff --output=x.txt',
      'git log --output x',
      'git diff --no-index a b',
      'git show HEAD:$HOME',
      'git show "HEAD"',
      'git log *',
      'git show\tHEAD',
      'git showx',
      'git status;',
      'gh run view abc',
      'gh run view 12 --web',
      'gh run list --jq .',
      'gh run rerun 12',
      'gh run list --branch x;y',
    ])
      expect(checkCommand(base, c).behavior, c).toBe('deny');
  });

  it('chains, redirects and subcommands stay blocked', () => {
    for (const c of [
      'git status && rm -rf x',
      'git log; ls',
      'git show HEAD | cat',
      'git diff > out.txt',
      'git log >> out.txt',
      'git show $(whoami)',
      'git show `whoami`',
      'gh run view 1 && gh run list',
      `git add ${D}a.png && git commit -m x`,
    ])
      expect(checkCommand(base, c).behavior, c).toBe('deny');
  });

  it('the displayed list covers the documented commands', () => {
    const all = STANDARD_GRANT_GROUPS.flatMap((g) => g.grants.map((x) => x.command)).join('\n');
    for (const p of ['git show', 'git log', 'git ls-tree', 'git status', 'git diff', 'gh run list', 'gh run view', 'git checkout --ours|--theirs', 'git add'])
      expect(all).toContain(p);
  });
});
