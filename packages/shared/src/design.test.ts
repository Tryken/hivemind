import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesignSyncSchema, isSafeDesignPath, linkDesignRefs, parseDraftName } from './design';
import { decide, type PermissionContext } from './permissions';

describe('isSafeDesignPath', () => {
  it('accepts plain relative paths with whitelisted extensions', () => {
    for (const p of ['a.html', 'P-02 board.html', 'sub/dir/tokens.CSS', 'x.WEBP', 'a.b.json'])
      expect(isSafeDesignPath(p)).toBe(true);
  });

  it('rejects traversal, absolute, hidden, odd and non-whitelisted paths', () => {
    const bad = ['', '..', '../a.html', 'a/../b.html', 'a/..b.html', '/etc/a.html', 'a\\b.html', 'C:/a.html', '.env.html',
      'a//b.html', 'a/.hidden/b.html', 'x.exe', 'x', 'x.html.', 'a%2e%2e/b.html', 'a\0.html', 'x'.repeat(201) + '.html', 'dir/.html'];
    for (const p of bad) expect(isSafeDesignPath(p), p).toBe(false);
    expect(isSafeDesignPath(5)).toBe(false);
    expect(isSafeDesignPath(undefined)).toBe(false);
  });
});

describe('DesignSyncSchema', () => {
  it('validates the sync message', () => {
    const ok = { repoPath: 'D:/r', files: [{ path: 'a.html', encoding: 'utf8', data: 'x' }], present: ['a.html'] };
    expect(DesignSyncSchema.safeParse(ok).success).toBe(true);
    expect(DesignSyncSchema.safeParse({ ...ok, present: ['../a.html'] }).success).toBe(false);
    expect(DesignSyncSchema.safeParse({ ...ok, files: [{ ...ok.files[0], encoding: 'hex' }] }).success).toBe(false);
  });
});

describe('draft names and references', () => {
  it('parses the id from the file name', () => {
    expect(parseDraftName('sub/p-02-board view.html')).toEqual({ id: 'P-02', name: 'board view' });
    expect(parseDraftName('P-03.html')).toEqual({ id: 'P-03', name: 'P-03' });
    expect(parseDraftName('Start.html')).toEqual({ id: 'Start', name: 'Start' });
  });

  it('turns "Design: P-02" into a link', () => {
    expect(linkDesignRefs('Siehe Design: p-02 und Design:P-3.', 'CBS')).toBe(
      'Siehe [Design: P-02](/p/CBS/design?d=P-02) und [Design: P-3](/p/CBS/design?d=P-3).',
    );
    expect(linkDesignRefs('nichts', 'CBS')).toBe('nichts');
  });
});

describe('design/ is read only for agents', () => {
  const dev: PermissionContext = { root: '/work', role: 'developer', tools: ['Read', 'Edit', 'Write'], commands: [], path: posix };
  it('denies writes, allows reads', () => {
    expect(decide(dev, 'Write', { file_path: 'design/tokens.json' }).behavior).toBe('deny');
    expect(decide(dev, 'Edit', { file_path: '/work/design/x/a.html' }).behavior).toBe('deny');
    expect(decide(dev, 'Read', { file_path: 'design/tokens.json' }).behavior).toBe('allow');
    expect(decide(dev, 'Write', { file_path: 'src/design/a.ts' }).behavior).toBe('allow');
  });
});
