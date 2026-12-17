import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/db';
import type { GithubCiService } from './github-ci.service';
import { CODE_TTL_MS, TicketCodeService, codeLinks, codeSummary, fileAnchor } from './ticket-code.service';

function fakeDb(results: unknown[][]) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin']) chain[m] = () => chain;
  chain.where = () => Promise.resolve(results.shift() ?? []);
  return chain as unknown as Db;
}

const row: { projectId: string; repo: string | null; account: string | null; base: string | null; branch: string | null } = {
  projectId: 'p1',
  repo: 'o/r',
  account: 'a1',
  base: null,
  branch: 'HIVE-1-x',
};
const compare = {
  ahead_by: 2,
  commits: [
    { commit: { message: 'erster', committer: { date: '2026-01-01T09:00:00Z' } } },
    { commit: { message: 'zweiter\n\nText', committer: { date: '2026-01-01T09:50:00Z' } } },
  ],
  files: [
    { filename: 'a.ts', status: 'added', additions: 10, deletions: 0 },
    { filename: 'b.ts', status: 'modified', additions: 3, deletions: 2 },
    { filename: 'c.ts', status: 'removed', additions: 0, deletions: 7 },
    { filename: 'd.ts', status: 'renamed', additions: 1, deletions: 1 },
  ],
};

describe('codeLinks', () => {
  it('builds the three GitHub links', () => {
    expect(codeLinks('o/r', 'dev', 'HIVE-1-x')).toEqual({
      branch: 'https://github.com/o/r/tree/HIVE-1-x',
      compare: 'https://github.com/o/r/compare/dev...HIVE-1-x',
      commits: 'https://github.com/o/r/commits/HIVE-1-x',
    });
  });
});

describe('TicketCodeService', () => {
  it('maps a compare answer: links, commit summary, files, sums', async () => {
    const read = vi.fn().mockResolvedValue(compare);
    const s = new TicketCodeService(fakeDb([[row]]), { read } as unknown as GithubCiService);
    const r = await s.forTicket('HIVE-1');
    expect(read).toHaveBeenCalledWith('p1', '/compare/dev...HIVE-1-x?per_page=100');
    expect(r).toMatchObject({ state: 'ok', ahead: 2, lastCommitAt: '2026-01-01T09:50:00Z', lastCommitMessage: 'zweiter', additions: 14, deletions: 10, truncated: false });
    expect(r.files.map((f) => f.status)).toEqual(['new', 'changed', 'deleted', 'changed']);
    const anchor = createHash('sha256').update('a.ts').digest('hex');
    expect(r.files[0]!.url).toBe(`https://github.com/o/r/compare/dev...HIVE-1-x#diff-${anchor}`);
    expect(fileAnchor('a.ts')).toBe(`diff-${anchor}`);
  });

  it('caches shortly', async () => {
    const read = vi.fn().mockResolvedValue(compare);
    const s = new TicketCodeService(fakeDb([[row], [row], [row]]), { read } as unknown as GithubCiService);
    await s.forTicket('HIVE-1');
    await s.forTicket('HIVE-1');
    expect(read).toHaveBeenCalledTimes(1);
    vi.spyOn(s as unknown as { now: () => number }, 'now').mockReturnValue(Date.now() + CODE_TTL_MS + 1);
    await s.forTicket('HIVE-1');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('flags truncated file lists at 300 files', async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}`, status: 'modified', additions: 1, deletions: 0 }));
    const s = new TicketCodeService(fakeDb([[row]]), { read: vi.fn().mockResolvedValue({ ...compare, files }) } as unknown as GithubCiService);
    expect((await s.forTicket('HIVE-1')).truncated).toBe(true);
  });

  it('branch gone (404) is an empty state, other errors keep branch and links', async () => {
    const gone = new TicketCodeService(fakeDb([[row]]), { read: vi.fn().mockRejectedValue(new Error('x (GitHub 404)')) } as unknown as GithubCiService);
    expect(await gone.forTicket('HIVE-1')).toMatchObject({ state: 'gone', files: [], links: expect.any(Object) });
    const bad = new TicketCodeService(fakeDb([[row]]), { read: vi.fn().mockRejectedValue(new Error('Rate limit')) } as unknown as GithubCiService);
    expect(await bad.forTicket('HIVE-1')).toMatchObject({ state: 'error', error: 'Rate limit', branch: 'HIVE-1-x' });
  });

  it('no branch / no GitHub link: no links, no GitHub call', async () => {
    const read = vi.fn();
    const s = new TicketCodeService(fakeDb([[{ ...row, branch: null }], [{ ...row, repo: null }], [{ ...row, account: null }]]), { read } as unknown as GithubCiService);
    expect(await s.forTicket('HIVE-1')).toMatchObject({ linked: true, branch: null, links: null });
    expect(await s.forTicket('HIVE-1')).toMatchObject({ linked: false, branch: 'HIVE-1-x', links: null });
    expect(await s.forTicket('HIVE-1')).toMatchObject({ linked: false, branch: 'HIVE-1-x', links: null });
    expect(read).not.toHaveBeenCalled();
  });

  it('copes with sparse GitHub answers and a custom base branch', async () => {
    const mk = (body: unknown, r = row) => new TicketCodeService(fakeDb([[r]]), { read: vi.fn().mockResolvedValue(body) } as unknown as GithubCiService);
    expect(await mk(null).forTicket('HIVE-1')).toMatchObject({ ahead: 0, files: [], lastCommitAt: null, lastCommitMessage: null });
    const sparse = await mk({ commits: [{ commit: { author: { date: 'D' } } }, { commit: { author: { date: 'A' } } }], files: [{}] }, { ...row, base: 'main' }).forTicket('HIVE-1');
    expect(sparse).toMatchObject({ base: 'main', ahead: 2, lastCommitAt: 'A', lastCommitMessage: null });
    expect(sparse.files[0]).toMatchObject({ filename: '', status: 'changed', additions: 0, deletions: 0 });
    expect(await mk({ commits: [{}] }).forTicket('HIVE-1')).toMatchObject({ lastCommitAt: null });
    expect(await mk({ commits: [{ commit: { message: 'm', committer: { date: 'C' } } }] }).forTicket('HIVE-1')).toMatchObject({ lastCommitAt: 'C', lastCommitMessage: 'm' });
  });

  it('survives a non-Error rejection', async () => {
    const s = new TicketCodeService(fakeDb([[row]]), { read: vi.fn().mockRejectedValue('x') } as unknown as GithubCiService);
    expect(await s.forTicket('HIVE-1')).toMatchObject({ state: 'error', error: 'GitHub nicht erreichbar' });
  });

  it('summarises the commits only when the compare was read', async () => {
    const s = new TicketCodeService(fakeDb([[row], [row]]), { read: vi.fn().mockResolvedValue(compare) } as unknown as GithubCiService);
    expect(codeSummary(await s.forTicket('HIVE-1'))).toEqual({ ahead: 2, lastCommitAt: '2026-01-01T09:50:00Z', lastCommitMessage: 'zweiter' });
    expect(codeSummary({ ...(await s.forTicket('HIVE-1')), state: 'gone' })).toBeNull();
  });

  it('rejects unknown tickets', async () => {
    const s = new TicketCodeService(fakeDb([[]]), {} as unknown as GithubCiService);
    await expect(s.forTicket('HIVE-9')).rejects.toThrow();
    await expect(s.forTicket('nonsense')).rejects.toThrow();
  });
});
