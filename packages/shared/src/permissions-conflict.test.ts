import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, isGeneratedPath, type PermissionContext } from './permissions';

const base: PermissionContext = { root: '/w', role: 'developer', tools: ['Bash'], commands: [], path: posix, baseBranch: 'dev', pushTarget: 'HIVE-1-x' };
const PNG = 'apps/web/e2e/__screenshots__/linux/a.png';

describe('HIVE-222: merge conflicts in generated files', () => {
  for (const role of ['developer', 'reviewer', 'designer'] as const) {
    it(`${role} resolves a conflicting reference image without a request`, () => {
      const ctx = { ...base, role };
      for (const c of [
        `git checkout --ours ${PNG}`,
        `git checkout --theirs -- ${PNG}`,
        `git checkout HEAD -- ${PNG}`,
        `git restore --source=HEAD ${PNG}`,
        `git restore --source=HEAD --staged --worktree -- ${PNG}`,
        `git restore --theirs ${PNG}`,
        `git add ${PNG}`,
        `git rm ${PNG}`,
        'git checkout --ours apps/web/e2e/diff-report.txt',
        'git commit --no-edit',
      ])
        expect(checkCommand(ctx, c), c).toEqual({ behavior: 'allow' });
    });
  }

  it('refuses other files, traversal and the consultant', () => {
    expect(checkCommand(base, 'git checkout --ours apps/server/src/a.ts').behavior).toBe('deny');
    expect(checkCommand(base, `git checkout --ours apps/web/e2e/__screenshots__/../../x.ts`).behavior).toBe('deny');
    expect(checkCommand(base, 'git add .').behavior).toBe('deny');
    expect(checkCommand({ ...base, role: 'consultant' }, `git add ${PNG}`).behavior).toBe('deny');
    expect(isGeneratedPath(`./${PNG}`)).toBe(true);
    expect(isGeneratedPath(`${PNG}*`)).toBe(false);
  });
});
