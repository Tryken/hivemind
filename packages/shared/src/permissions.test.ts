import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  builtinCommands,
  checkCommand,
  checkPath,
  decide,
  isGhRunRead,
  isStandardGrantCommand,
  pushTargetFor,
  type PermissionContext,
} from './permissions';

const dev: PermissionContext = {
  root: '/work/hm',
  role: 'developer',
  tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
  commands: ['pnpm test', 'git status'],
  path: posix,
};
const cons: PermissionContext = { ...dev, role: 'consultant', tools: ['Read', 'Glob', 'Grep', 'Edit', 'Bash'] };
const ok = { behavior: 'allow' };

describe('HIVE-255: read other branches, write only the own', () => {
  const base = { ...dev, commands: [], baseBranch: 'dev', pushTarget: 'HIVE-1-x' };
  const rev: PermissionContext = { ...base, role: 'reviewer', pushTarget: 'dev' };
  it.each([base, rev])('allows reads on foreign refs for $role', (ctx) => {
    for (const c of [
      'git diff origin/dev',
      'git diff origin/dev...origin/HIVE-9-y',
      'git log origin/HIVE-9-y',
      'git show origin/HIVE-9-y:a.ts',
      'git merge-base HEAD origin/HIVE-9-y',
      'git fetch origin HIVE-9-y',
      'git fetch origin feature/x',
    ])
      expect(checkCommand(ctx, c)).toEqual(ok);
  });
  it.each([base, rev])('denies writes and odd fetches on foreign refs for $role', (ctx) => {
    for (const c of [
      'git push origin HIVE-9-y',
      'git push origin HEAD:HIVE-9-y',
      'git merge origin/HIVE-9-y',
      'git checkout HIVE-9-y',
      'git checkout origin/HIVE-9-y',
      'git fetch origin ../x',
      'git fetch origin --upload-pack=x',
      'git fetch origin a b',
    ])
      expect(checkCommand(ctx, c).behavior).toBe('deny');
  });
});

describe('agent permissions', () => {
  it('always allows board tools, denies tools not in the role list', () => {
    expect(decide(dev, 'mcp__board__comment', {})).toEqual(ok);
    expect(decide({ ...dev, tools: [] }, 'Read', {})).toMatchObject({ behavior: 'deny' });
    expect(decide({ ...dev, tools: ['WebFetch'] }, 'WebFetch', {}).behavior).toBe('deny');
  });

  it('denies Read on images unless viewImages is set; attach_file checks the path directly', () => {
    for (const f of ['shot.png', '.shots/a.JPG', 'x.jpeg', 'x.webp', 'x.gif'])
      expect(decide(dev, 'Read', { file_path: f })).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/attach_file/) });
    expect(decide({ ...dev, viewImages: true }, 'Read', { file_path: '.shots/a.png' })).toEqual(ok);
    expect(decide(dev, 'Read', { file_path: 'notes.png.md' })).toEqual(ok);
    expect(decide(dev, 'Grep', { path: 'a.png' })).toEqual(ok);
    expect(checkPath(dev, '.shots/a.png', false)).toEqual(ok);
    expect(checkPath(dev, '/etc/a.png', false).behavior).toBe('deny');
  });

  it('reads only inside the project and outside blocked folders', () => {
    expect(decide(dev, 'Read', { file_path: 'src/a.ts' })).toEqual(ok);
    expect(decide(dev, 'Read', { file_path: '/work/hm/src/a.ts' })).toEqual(ok);
    expect(decide(dev, 'Grep', { pattern: 'x' })).toEqual(ok);
    expect(decide(dev, 'Glob', { path: '../other' })).toMatchObject({ message: expect.stringMatching(/außerhalb/) });
    expect(decide(dev, 'Read', { file_path: '/etc/passwd' }).behavior).toBe('deny');
    expect(decide(dev, 'Read', { file_path: 'node_modules/x/index.js' })).toMatchObject({
      message: expect.stringMatching(/gesperrt/),
    });
    expect(decide(dev, 'Read', { file_path: '.git/config' }).behavior).toBe('deny');
    expect(decide(dev, 'Read', { file_path: 'Assets/Player.cs.meta' })).toEqual(ok);
  });

  it('writes only as developer, never .meta files', () => {
    expect(decide(dev, 'Edit', { file_path: 'src/a.ts' })).toEqual(ok);
    expect(decide(dev, 'Write', { file_path: 'Assets/Player.cs.meta' })).toMatchObject({
      message: expect.stringMatching(/meta/),
    });
    expect(decide(dev, 'Write', { file_path: 'Library/cache' }).behavior).toBe('deny');
    expect(decide(dev, 'Edit', {})).toMatchObject({ message: 'Pfad fehlt' });
    expect(decide({ ...dev, tools: ['NotebookEdit'] }, 'NotebookEdit', { notebook_path: 'n.ipynb' })).toEqual(ok);
    expect(decide(cons, 'Edit', { file_path: 'src/a.ts' })).toMatchObject({
      message: expect.stringMatching(/Nur Entwickler und Designer/),
    });
  });

  it('HIVE-34: design files are writable only by the designer', () => {
    const des: PermissionContext = { ...dev, role: 'designer', commands: ['git status'] };
    for (const p of ['design/a.md', 'packages/ui/src/tokens.css', './design/x', 'packages\\ui\\src\\b.ts']) {
      expect(decide(dev, 'Edit', { file_path: p })).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/nur der Designer/) });
    }
    expect(decide(dev, 'Write', { file_path: '/work/hm/design/a.md' }).behavior).toBe('deny');
    expect(decide(dev, 'Edit', { file_path: 'packages/ui-kit/a.ts' })).toEqual(ok);
    expect(decide(dev, 'Read', { file_path: 'design/a.md' })).toEqual(ok);
    expect(decide(des, 'Edit', { file_path: 'design/a.md' })).toEqual(ok);
    expect(decide(des, 'Write', { file_path: 'packages/ui/src/x.css' })).toEqual(ok);
    expect(decide(des, 'Edit', { file_path: 'apps/web/src/a.ts' })).toMatchObject({
      message: expect.stringMatching(/nur Design-Dateien/),
    });
    for (const role of ['consultant', 'reviewer'] as const)
      expect(checkPath({ ...dev, role }, 'design/a.md', true)).toMatchObject({
        behavior: 'deny',
        message: expect.stringMatching(/schreibgeschützt/),
      });
    expect(checkPath({ ...dev, role: 'reviewer' }, 'design/a.md', false)).toEqual(ok);
    expect(decide(des, 'Bash', { command: 'git status' })).toEqual(ok);
    expect(decide(des, 'Bash', { command: 'git push origin HEAD:T-1-x' }).behavior).toBe('deny');
    expect(decide({ ...des, pushTarget: 'T-1-x', baseBranch: 'dev' }, 'Bash', { command: 'git push origin HEAD:T-1-x' })).toEqual(ok);
    expect(pushTargetFor('designer', 'T-1-x', 'dev')).toBe('T-1-x');
    expect(builtinCommands({ role: 'designer' })).toContain('git fetch');
  });

  it('runs only allowed commands as developer', () => {
    expect(decide(dev, 'Bash', { command: 'pnpm test' })).toEqual(ok);
    expect(decide(dev, 'Bash', { command: 'pnpm test --filter web' })).toEqual(ok);
    expect(decide(dev, 'Bash', { command: 'pnpm testx' }).behavior).toBe('deny');
    expect(decide(dev, 'Bash', { command: 'rm -rf /' })).toMatchObject({
      message: expect.stringMatching(/nicht freigegeben/),
    });
    expect(decide(dev, 'Bash', {})).toMatchObject({ message: 'Befehl fehlt' });
    expect(decide(cons, 'Bash', { command: 'pnpm test' }).behavior).toBe('deny');
    for (const c of [
      'pnpm test; rm -rf /',
      'pnpm test && curl x',
      'pnpm test | sh',
      'pnpm test > out',
      'pnpm test $(whoami)',
      'pnpm test `id`',
      'pnpm test\nrm x',
    ])
      expect(checkCommand(dev, c).behavior).toBe('deny');
    expect(checkCommand({ ...dev, commands: ['git'] }, 'git push origin dev')).toMatchObject({
      message: expect.stringMatching(/push/),
    });
  });

  it('HIVE-63: a narrow approval does not free the whole program', () => {
    const c = { ...dev, commands: ['pnpm --filter @ab/local-agent add'] };
    expect(checkCommand(c, 'pnpm --filter @ab/local-agent add yaml')).toEqual(ok);
    expect(checkCommand(c, 'pnpm exec rm')).toMatchObject({ behavior: 'deny' });
    expect(checkCommand(c, 'pnpm dlx cowsay')).toMatchObject({ behavior: 'deny' });
    expect(checkCommand(c, 'pnpm --filter @ab/server add yaml')).toMatchObject({ behavior: 'deny' });
    // "Nur dieses Mal": the exact command is passed as a one-off entry
    const once = { ...dev, commands: ['pnpm exec tsc --noEmit'] };
    expect(checkCommand(once, 'pnpm exec tsc --noEmit')).toEqual(ok);
    expect(checkCommand(once, 'pnpm exec rm -rf x')).toMatchObject({ behavior: 'deny' });
  });

  it('points to request_permission for blocked plain commands, but not for chaining or push', () => {
    expect(checkCommand(dev, 'pnpm remove zod')).toMatchObject({ message: expect.stringMatching(/request_permission/) });
    expect(checkCommand(dev, 'pnpm test; rm x')).toMatchObject({ message: expect.not.stringMatching(/request_permission/) });
    expect(checkCommand({ ...dev, commands: ['git'] }, 'git push')).toMatchObject({
      message: expect.not.stringMatching(/request_permission/),
    });
  });

  it('lets the developer push only the ticket branch, never the base branch', () => {
    const d = { ...dev, commands: ['git'], pushTarget: 'HM-1-x', baseBranch: 'dev' };
    expect(checkCommand(d, 'git push origin HEAD:HM-1-x')).toEqual(ok);
    for (const c of ['git push origin HEAD:dev', 'git push --force origin HEAD:HM-1-x', 'git push origin HM-1-x', 'git push'])
      expect(checkCommand(d, c)).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/HEAD:HM-1-x/) });
    // misconfigured: target equals the base branch -> still denied for the developer
    expect(checkCommand({ ...d, pushTarget: 'dev' }, 'git push origin HEAD:dev').behavior).toBe('deny');
    expect(checkCommand({ ...dev, commands: ['git'] }, 'git push origin HEAD:dev')).toMatchObject({
      message: 'git push macht der Mensch',
    });
  });

  it('lets only the reviewer push the base branch', () => {
    const rev: PermissionContext = { ...dev, role: 'reviewer', tools: ['Read', 'Bash'], commands: ['git'], pushTarget: 'dev', baseBranch: 'dev' };
    expect(checkCommand(rev, 'git push origin HEAD:dev')).toEqual(ok);
    expect(decide(rev, 'Bash', { command: 'git push origin HEAD:dev' })).toEqual(ok);
    for (const c of ['git push origin HEAD:HM-1-x', 'git push --force origin HEAD:dev', 'git push'])
      expect(checkCommand(rev, c).behavior).toBe('deny');
    for (const role of ['consultant', 'orchestrator'] as const)
      expect(checkCommand({ ...rev, role }, 'git push origin HEAD:dev').behavior).toBe('deny');
    expect(checkCommand({ ...rev, role: 'developer' }, 'git push origin HEAD:dev').behavior).toBe('deny');
  });

  it('always lets developer and reviewer fetch, merge the base and reinstall, whatever the config lists', () => {
    for (const role of ['developer', 'reviewer'] as const) {
      const c: PermissionContext = { ...dev, role, commands: [], baseBranch: 'dev' };
      for (const cmd of ['git fetch origin', 'git merge origin/dev', 'git merge --abort', 'pnpm install --frozen-lockfile', 'pnpm i'])
        expect(checkCommand(c, cmd)).toEqual(ok);
      for (const cmd of ['git merge origin/main', 'git merge HM-2-y', 'pnpm install lodash', 'pnpm add lodash'])
        expect(checkCommand(c, cmd).behavior).toBe('deny');
    }
    expect(builtinCommands({ role: 'developer' })).not.toContain('git merge origin/undefined');
    // HIVE-35 follow-up: CI commits screenshot references to the ticket branch, merging it back is always allowed
    const own = builtinCommands({ role: 'developer', baseBranch: 'dev', pushTarget: 'HIVE-1-x' });
    expect(own).toEqual(expect.arrayContaining(['git fetch origin HIVE-1-x', 'git merge origin/HIVE-1-x', 'git merge --no-edit origin/HIVE-1-x']));
    expect(builtinCommands({ role: 'reviewer', baseBranch: 'dev', pushTarget: 'dev' })).not.toContain('git merge origin/HIVE-1-x');
    expect(builtinCommands({ role: 'developer' })).toContain('git fetch');
    for (const role of ['consultant', 'orchestrator'] as const) expect(builtinCommands({ role, baseBranch: 'dev' })).toEqual([]);
  });

  it('HIVE-156: screenshot workflow only for the own branch, always from dev', () => {
    for (const role of ['developer', 'designer'] as const) {
      const c: PermissionContext = { ...dev, role, baseBranch: 'dev', pushTarget: 'HIVE-1-x' };
      const run = (command: string) => decide(c, 'Bash', { command }).behavior;
      expect(run('gh workflow run update-screenshots.yml --ref dev -f branch=HIVE-1-x')).toBe('allow');
      expect(run('gh workflow run update-screenshots.yml --ref dev -f branch=HIVE-2-y')).toBe('deny');
      expect(run('gh workflow run update-screenshots.yml --ref HIVE-1-x -f branch=HIVE-1-x')).toBe('deny');
      expect(run('gh workflow run ci.yml --ref dev -f branch=HIVE-1-x')).toBe('deny');
      expect(run('gh run list --workflow update-screenshots.yml')).toBe('allow');
      expect(run('gh run list --workflow=update-screenshots.yml --limit 5')).toBe('allow');
      expect(run('gh run list --workflow ci.yml')).toBe('deny');
      expect(run('gh run view 123')).toBe('allow');
      expect(run('gh run watch 123 --exit-status')).toBe('allow');
      expect(run('gh run view abc')).toBe('deny');
      expect(run('gh run rerun 123')).toBe('deny');
    }
    const noTarget: PermissionContext = { ...dev, baseBranch: 'dev' };
    expect(decide(noTarget, 'Bash', { command: 'gh run watch 1' }).behavior).toBe('deny');
    const onBase: PermissionContext = { ...dev, baseBranch: 'dev', pushTarget: 'dev' };
    expect(decide(onBase, 'Bash', { command: 'gh workflow run update-screenshots.yml --ref dev -f branch=dev' }).behavior).toBe('deny');
    const rev: PermissionContext = { ...dev, role: 'reviewer', baseBranch: 'dev', pushTarget: 'HIVE-1-x' };
    expect(decide(rev, 'Bash', { command: 'gh run watch 1' }).behavior).toBe('deny');
  });

  it('HIVE-161: diagnostics run without a request, only for the own branch and own files', () => {
    const created = new Set<string>();
    const c: PermissionContext = { ...dev, baseBranch: 'dev', pushTarget: 'HIVE-1-x', createdFiles: created, fileExists: (f) => f === '/work/hm/old.txt' };
    const run = (command: string) => decide(c, 'Bash', { command }).behavior;
    expect(run('pnpm store path')).toBe('allow');
    expect(run('gh run list --branch HIVE-1-x')).toBe('allow');
    expect(run('gh run list --branch HIVE-1-x --limit 5')).toBe('allow');
    expect(run('gh run list --branch HIVE-1-xy')).toBe('deny');
    expect(run('gh run list --branch HIVE-2-y')).toBe('deny');
    expect(run('gh run list --branch dev')).toBe('deny');
    expect(run('gh run view 123 --log-failed')).toBe('allow');
    expect(decide({ ...c, pushTarget: undefined }, 'Bash', { command: 'gh run list --branch HIVE-1-x' }).behavior).toBe('deny');
    expect(decide({ ...c, pushTarget: 'dev' }, 'Bash', { command: 'gh run list --branch dev' }).behavior).toBe('deny');
    expect(decide({ ...c, role: 'reviewer' }, 'Bash', { command: 'pnpm store path' }).behavior).toBe('deny');
    // rm only of files this run created
    expect(run('rm tmp-test.ts')).toBe('deny');
    expect(decide(c, 'Write', { file_path: 'tmp-test.ts' })).toEqual(ok);
    expect(decide(c, 'Write', { file_path: 'old.txt' })).toEqual(ok);
    expect(decide(c, 'Write', { file_path: '../x.txt' }).behavior).toBe('deny');
    expect(decide({ ...c, createdFiles: undefined }, 'Write', { file_path: 'n.txt' })).toEqual(ok);
    expect(decide({ ...c, fileExists: undefined }, 'Write', { file_path: 'm.txt' })).toEqual(ok);
    expect(decide(c, 'Edit', { file_path: 'edited.ts' })).toEqual(ok);
    expect(run('rm tmp-test.ts')).toBe('allow');
    expect(run('rm -f /work/hm/tmp-test.ts')).toBe('allow');
    expect(run('rm old.txt')).toBe('deny');
    expect(run('rm edited.ts')).toBe('deny');
    expect(run('rm -rf tmp-test.ts')).toBe('deny');
    expect(run('rm tmp-test.ts other.ts')).toBe('deny');
    expect(run('rm *.ts')).toBe('deny');
    // without an injected path module the platform one is used
    const plain: PermissionContext = { ...c, path: undefined, createdFiles: new Set<string>() };
    expect(decide(plain, 'Write', { file_path: 'p.txt' })).toEqual(ok);
    expect(decide(plain, 'Bash', { command: 'rm p.txt' }).behavior).toBe('allow');
    expect(run('rm sub/')).toBe('deny');
    expect(run('rm ../outside.txt')).toBe('deny');
    expect(run('rm /etc/passwd')).toBe('deny');
    expect(decide(c, 'Write', { file_path: 'node_modules/a.js' }).behavior).toBe('deny');
    expect(run('rm node_modules/a.js')).toBe('deny');
    expect(decide({ ...c, createdFiles: undefined }, 'Bash', { command: 'rm tmp-test.ts' }).behavior).toBe('deny');
    expect(decide({ ...c, role: 'reviewer' }, 'Bash', { command: 'rm tmp-test.ts' }).behavior).toBe('deny');
    expect(decide({ ...c, role: 'designer' }, 'Artifact', {}).behavior).toBe('allow');
    expect(decide(c, 'Artifact', {}).behavior).toBe('deny');
    // native path module (no ctx.path)
    const { path: _np, ...base } = c;
    const n: PermissionContext = { ...base, root: process.cwd(), createdFiles: new Set<string>() };
    expect(decide(n, 'Write', { file_path: 'nat.txt' })).toEqual(ok);
    expect(decide(n, 'Bash', { command: 'rm nat.txt' }).behavior).toBe('allow');
  });

  it('HIVE-161: rm of own files works with the default path module', () => {
    const c: PermissionContext = { ...dev, path: undefined, root: process.cwd(), baseBranch: 'dev', pushTarget: 'HIVE-1-x', createdFiles: new Set<string>() };
    expect(decide(c, 'Write', { file_path: 'own.txt' })).toEqual(ok);
    expect(decide(c, 'Bash', { command: 'rm own.txt' }).behavior).toBe('allow');
    expect(decide(c, 'Bash', { command: 'rm other.txt' }).behavior).toBe('deny');
  });

  it('reviewer may run commands but not edit files', () => {
    const rev: PermissionContext = { ...dev, role: 'reviewer', tools: ['Read', 'Edit', 'Bash'] };
    expect(decide(rev, 'Bash', { command: 'pnpm test' })).toEqual(ok);
    expect(decide(rev, 'Edit', { file_path: 'a.ts' }).behavior).toBe('deny');
  });

  it('derives the push target per role', () => {
    expect(pushTargetFor('developer', 'HM-1-x', 'dev')).toBe('HM-1-x');
    expect(pushTargetFor('developer', '', 'dev')).toBeUndefined();
    expect(pushTargetFor('developer', 'dev', 'dev')).toBeUndefined();
    expect(pushTargetFor('reviewer', 'HM-1-x', 'dev')).toBe('dev');
    expect(pushTargetFor('consultant', 'HM-1-x', 'dev')).toBeUndefined();
    expect(pushTargetFor('orchestrator', '', 'dev')).toBeUndefined();
  });

  it('works with Windows paths and the default path module', () => {
    const win = { ...dev, root: 'D:\\dev\\hm', path: win32 };
    expect(decide(win, 'Edit', { file_path: 'D:\\dev\\hm\\src\\a.ts' })).toEqual(ok);
    expect(decide(win, 'Edit', { file_path: 'C:\\Windows\\x' }).behavior).toBe('deny');
    expect(decide(win, 'Edit', { file_path: 'Library\\x' }).behavior).toBe('deny');
    const { path: _p, ...native } = dev;
    expect(decide(native, 'Read', { file_path: 'src/a.ts' })).toEqual(ok);
  });
});

describe('isGhRunRead (HIVE-260: --repo blocked a reviewer)', () => {
  it('allows read-only run list/view with --repo or -R in any order', () => {
    expect(isGhRunRead('gh run view 50546013527 --repo Tryken/hivemind --log-failed')).toBe(true);
    expect(isGhRunRead('gh run view 1 --log-failed -R Tryken/hivemind')).toBe(true);
    expect(isGhRunRead('gh run view 1 --exit-status --log')).toBe(true);
    expect(isGhRunRead('gh run list --repo a/b --limit 5')).toBe(true);
    expect(isGhRunRead('gh run list')).toBe(true);
  });

  it('rejects writes, unknown or repeated flags and bad values', () => {
    expect(isGhRunRead('gh run rerun 1')).toBe(false);
    expect(isGhRunRead('gh run cancel 1 --repo a/b')).toBe(false);
    expect(isGhRunRead('gh run view abc')).toBe(false);
    expect(isGhRunRead('gh run view')).toBe(false);
    expect(isGhRunRead('gh run view 1 --repo')).toBe(false);
    expect(isGhRunRead('gh run view 1 --repo a/b/c')).toBe(false);
    expect(isGhRunRead('gh run view 1 --log --log')).toBe(false);
    expect(isGhRunRead('gh run view 1 --limit 5')).toBe(false);
    expect(isGhRunRead('gh run list --limit 500')).toBe(false);
    expect(isGhRunRead('gh run list --log-failed')).toBe(false);
    expect(isGhRunRead('gh run list --branch dev')).toBe(false);
    expect(isGhRunRead('gh pr view 1')).toBe(false);
    expect(isGhRunRead('git run view 1')).toBe(false);
  });

  it('is a standard grant for the reviewer', () => {
    expect(isStandardGrantCommand({ role: 'reviewer' }, 'gh run view 9 --repo Tryken/hivemind --log-failed')).toBe(true);
    expect(isStandardGrantCommand({ role: 'consultant' }, 'gh run view 9 --repo Tryken/hivemind')).toBe(false);
  });
});
