import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand, decide, type PermissionContext } from './permissions';

const dev: PermissionContext = {
  root: '/work/hm',
  role: 'developer',
  tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
  commands: ['pnpm test', 'git status'],
  path: posix,
};
const cons: PermissionContext = { ...dev, role: 'consultant', tools: ['Read', 'Glob', 'Grep', 'Edit', 'Bash'] };
const ok = { behavior: 'allow' };

describe('agent permissions', () => {
  it('always allows board tools, denies tools not in the role list', () => {
    expect(decide(dev, 'mcp__board__comment', {})).toEqual(ok);
    expect(decide({ ...dev, tools: [] }, 'Read', {})).toMatchObject({ behavior: 'deny' });
    expect(decide({ ...dev, tools: ['WebFetch'] }, 'WebFetch', {}).behavior).toBe('deny');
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
      message: expect.stringMatching(/Nur der Entwickler/),
    });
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

  it('points to request_permission for blocked plain commands, but not for chaining or push', () => {
    expect(checkCommand(dev, 'pnpm remove zod')).toMatchObject({ message: expect.stringMatching(/request_permission/) });
    expect(checkCommand(dev, 'pnpm test; rm x')).toMatchObject({ message: expect.not.stringMatching(/request_permission/) });
    expect(checkCommand({ ...dev, commands: ['git'] }, 'git push')).toMatchObject({
      message: expect.not.stringMatching(/request_permission/),
    });
  });

  it('allows exactly the push to the base branch when auto-merge is on', () => {
    const merge = { ...dev, commands: ['git'], pushTarget: 'dev' };
    expect(checkCommand(merge, 'git push origin HEAD:dev')).toEqual(ok);
    for (const c of ['git push origin HEAD:main', 'git push --force origin HEAD:dev', 'git push origin dev', 'git push'])
      expect(checkCommand(merge, c)).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/HEAD:dev/) });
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
