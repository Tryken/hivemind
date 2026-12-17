import { describe, expect, it, vi } from 'vitest';
import { ScreenshotAttachService } from './screenshot-attach.service';

const SHA = 'a'.repeat(40);
const push = (over: Record<string, unknown> = {}) => ({
  ref: 'refs/heads/HIVE-1-x',
  after: SHA,
  head_commit: { message: 'Update screenshots' },
  repository: { full_name: 'o/r' },
  ...over,
});

function setup(existing: string[] = []) {
  const selects: unknown[][] = [[{ t: { id: 't1', projectId: 'p1', number: 1 }, key: 'HIVE' }], existing.map((n) => ({ n }))];
  const db = {
    select: () => ({
      from: () => ({ innerJoin: () => ({ innerJoin: () => ({ where: async () => selects[0] }), where: async () => selects[0] }), where: async () => selects[1] }),
    }),
  };
  const read = vi.fn(async (_p: string, path: string) => {
    if (path.startsWith('/commits/'))
      return {
        files: [
          { filename: 'a/b/one.png', status: 'modified', sha: 's1' },
          { filename: 'a/two.png', status: 'removed', sha: 's2' },
          { filename: 'a/c.ts', status: 'modified', sha: 's3' },
        ],
      };
    return { content: Buffer.from('png').toString('base64'), encoding: 'base64' };
  });
  const add = vi.fn(async () => ({}));
  const notifyScreenshots = vi.fn(async () => undefined);
  return {
    svc: new ScreenshotAttachService(db as never, { read } as never, { add, notifyScreenshots } as never),
    read,
    add,
    notifyScreenshots,
    selects,
  };
}

describe('ScreenshotAttachService', () => {
  it('attaches only changed PNGs of the screenshot commit', async () => {
    const { svc, add, notifyScreenshots } = setup();
    expect(await svc.onPush(push())).toBe(1);
    expect(notifyScreenshots).toHaveBeenCalledWith('t1', 'HIVE-1', 1);
    expect(add).toHaveBeenCalledWith('HIVE-1', expect.objectContaining({ fileName: 'ci-screenshot-aaaaaaa-one.png', mimeType: 'image/png' }));
  });

  it('adds nothing twice for the same SHA', async () => {
    const { svc, add } = setup(['ci-screenshot-aaaaaaa-one.png']);
    expect(await svc.onPush(push())).toBe(0);
    expect(add).not.toHaveBeenCalled();
  });

  it('ignores other commits, branches and payloads', async () => {
    const { svc, read } = setup();
    expect(await svc.onPush(push({ head_commit: { message: 'fix' } }))).toBe(0);
    expect(await svc.onPush(push({ ref: 'refs/tags/x' }))).toBe(0);
    expect(await svc.onPush(push({ after: 'zz' }))).toBe(0);
    expect(await svc.onPush(push({ repository: {} }))).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it('survives a failing upload', async () => {
    const { svc, add } = setup();
    add.mockRejectedValueOnce(new Error('disk'));
    expect(await svc.onPush(push())).toBe(0);
  });
});
