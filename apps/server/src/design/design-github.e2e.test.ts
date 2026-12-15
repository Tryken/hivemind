import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { DesignList } from '@ab/shared';
import { DESIGN_MAX_FILE_BYTES, DESIGN_MAX_FILES, isDoneColumn } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { DesignService } from './design.service';
import { createTestApp, signIn } from '../test-utils';
import { GithubRepoReader, RepoReadError, designAccept, pickFiles } from '../github/github-repo-reader';

const sha = (n: number) => String(n).padStart(40, '0');
const blob = (path: string, n: number, extra: Record<string, unknown> = {}) => ({
  path: `design/${path}`,
  mode: '100644',
  type: 'blob',
  sha: sha(n),
  size: 10,
  ...extra,
});

describe('pickFiles (Pfadprüfung und Größenlimits)', () => {
  const pick = (tree: Parameters<typeof pickFiles>[0]) =>
    pickFiles(tree, 'design/', designAccept, DESIGN_MAX_FILE_BYTES, DESIGN_MAX_FILES).map((f) => f.path);

  it('lehnt bösartige Pfade, Symlinks, Submodule und Fremdes ab', () => {
    expect(
      pick([
        blob('ok.html', 1),
        blob('../evil.html', 2),
        blob('a/../b.html', 3),
        blob('/abs.html', 4),
        blob('a\\b.html', 5),
        blob('link.html', 6, { mode: '120000' }),
        blob('sub', 7, { mode: '160000', type: 'commit' }),
        blob('dir', 8, { type: 'tree', mode: '040000' }),
        blob('script.exe', 9),
        { ...blob('x.html', 10), path: 'other/x.html' },
        blob('big.html', 11, { size: DESIGN_MAX_FILE_BYTES + 1 }),
      ]),
    ).toEqual(['ok.html']);
  });

  it('begrenzt die Dateianzahl', () => {
    const tree = Array.from({ length: DESIGN_MAX_FILES + 5 }, (_, i) => blob(`f${String(i).padStart(4, '0')}.html`, i + 1));
    expect(pick(tree)).toHaveLength(DESIGN_MAX_FILES);
  });
});

describe('GithubRepoReader (gefälschter GitHub-Client)', () => {
  const res = (status: number, body: unknown, etag?: string) => ({ status, body, headers: new Headers(etag ? { etag } : {}) });
  const make = (get: ReturnType<typeof vi.fn>) => {
    const r = new GithubRepoReader({} as never, {} as never, { get } as never);
    vi.spyOn(r as never as { link: () => Promise<unknown> }, 'link').mockResolvedValue({ token: 't', repo: 'o/r' });
    return r;
  };
  const commit = res(200, { sha: 'abc', commit: { tree: { sha: 'tree1' } } }, '"c1"');
  const tree = res(200, { tree: [blob('a.html', 1), blob('l.html', 2, { mode: '120000' })] });

  it('liest Commit und Baum, nutzt ETag und liefert 304 aus dem Cache', async () => {
    const get = vi.fn(async (path: string, _t: string, headers?: Record<string, string>) => {
      if (path.includes('/commits/')) return headers?.['If-None-Match'] ? res(304, null) : commit;
      return tree;
    });
    const r = make(get);
    const a = await r.snapshot('p', 'dev', 'design/', designAccept);
    const b = await r.snapshot('p', 'dev', 'design/', designAccept);
    expect(a).toEqual(b);
    expect(a.files.map((f) => f.path)).toEqual(['a.html']);
    expect(get).toHaveBeenCalledWith(expect.stringContaining('/commits/dev'), 't', { 'If-None-Match': '"c1"' });
  });

  it.each([
    ['Branch fehlt', [res(404, null)], /gibt es auf GitHub nicht/],
    ['unerwartete Antwort', [res(500, null)], /unerwartet \(500\)/],
    ['Baum fehlt', [commit, res(502, null)], /unerwartet \(502\)/],
    ['kein Baum', [commit, res(200, {})], /keinen Dateibaum/],
  ])('%s', async (_n, answers, msg) => {
    const get = vi.fn();
    for (const a of answers) get.mockResolvedValueOnce(a);
    await expect(make(get).snapshot('p', 'dev', 'design/', designAccept)).rejects.toThrow(msg);
  });

  it('macht aus Rate-Limit und Netzfehler einen klaren Satz', async () => {
    const { GithubError } = await import('../github/github.client');
    const get = vi.fn().mockRejectedValue(new GithubError('Das GitHub-Rate-Limit ist erreicht', 429));
    const r = make(get);
    await expect(r.snapshot('p', 'dev', 'design/', designAccept)).rejects.toThrow(RepoReadError);
    await expect(r.blob('p', sha(1), 100)).rejects.toThrow('Rate-Limit');
  });

  it('prüft Branch-Namen, Blob-Hash, Format und Größe', async () => {
    const r = make(vi.fn().mockResolvedValue(res(200, { content: Buffer.from('x'.repeat(50)).toString('base64'), encoding: 'base64' })));
    await expect(r.snapshot('p', '../x', 'design/', designAccept)).rejects.toThrow('Ungültiger Branch-Name');
    await expect(r.blob('p', '../x', 100)).rejects.toThrow('Ungültiger Blob');
    await expect(r.blob('p', sha(1), 10)).rejects.toThrow('zu groß');
    expect((await r.blob('p', sha(1), 100)).length).toBe(50);
    const bad = make(vi.fn().mockResolvedValue(res(404, null)));
    await expect(bad.blob('p', sha(1), 100)).rejects.toThrow('GitHub 404');
  });
});

describe('GithubRepoReader.link (Verknüpfung und Token)', () => {
  const dbOf = (...rows: unknown[][]) => {
    const q = vi.fn();
    for (const r of rows) q.mockReturnValueOnce({ from: () => ({ where: async () => r }) });
    return { select: q } as never;
  };
  const snap = (db: never) =>
    new GithubRepoReader(db, { appSecret: 'secret' } as never, { get: vi.fn() } as never).snapshot('p', 'dev', 'design/', designAccept);

  it('meldet fehlendes Projekt, Repository, Konto und unlesbaren Token klar', async () => {
    await expect(snap(dbOf([]))).rejects.toThrow('Kein GitHub-Repository');
    await expect(snap(dbOf([{ githubAccountId: null, githubRepo: 'o/r' }]))).rejects.toThrow('Kein GitHub-Repository');
    await expect(snap(dbOf([{ githubAccountId: 'a', githubRepo: null }]))).rejects.toThrow('Kein GitHub-Repository');
    await expect(snap(dbOf([{ githubAccountId: 'a', githubRepo: 'o/r' }], []))).rejects.toThrow('Kein GitHub-Zugang');
    await expect(snap(dbOf([{ githubAccountId: 'a', githubRepo: 'o/r' }], [{ tokenEnc: 'kaputt' }]))).rejects.toThrow('nicht lesbar');
  });

  it('behandelt eine fehlende Größe als 0', () => {
    expect(pickFiles([blob('a.html', 1, { size: undefined })], 'design/', designAccept, 10, 10)[0]?.size).toBe(0);
  });
});

describe('design aus GitHub', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let reader: GithubRepoReader;
  const get = (url: string) => app.inject({ method: 'GET', url: `/api/projects/GHD/design${url}`, cookies });
  const files: Record<string, string> = { [sha(1)]: '<p>A</p>', [sha(2)]: ':root{}' };

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'GH', key: 'GHD' }, cookies });
    reader = app.get(GithubRepoReader);
    vi.spyOn(reader, 'blob').mockImplementation(async (_p, s) => Buffer.from(files[s] ?? ''));
  });
  afterEach(() => app.close());

  it('füllt Design ohne Rechner aus GitHub und lädt nur Geändertes', async () => {
    const snap = vi.spyOn(reader, 'snapshot').mockResolvedValue({
      commit: 'a1b2c3d4e5',
      files: [
        { path: 'P-01-x.html', sha: sha(1), size: 8 },
        { path: 'tokens.css', sha: sha(2), size: 7 },
      ],
    });
    const sync = await app.inject({ method: 'POST', url: '/api/projects/GHD/design/sync', cookies });
    expect(sync.json()).toEqual({ ok: true, error: null });
    const list = (await get('')).json<DesignList>();
    expect(list.drafts.map((d) => d.id)).toEqual(['P-01']);
    expect(list.stand).toEqual({ source: 'github', ref: 'dev', commit: 'a1b2c3d4e5', fallbackReason: null });
    expect(reader.blob).toHaveBeenCalledTimes(2);

    await app.inject({ method: 'POST', url: '/api/projects/GHD/design/sync', cookies });
    expect(reader.blob).toHaveBeenCalledTimes(2); // unchanged: nothing downloaded
    expect(snap).toHaveBeenCalledWith(expect.any(String), 'dev', 'design/', designAccept);

    snap.mockResolvedValue({ commit: 'b', files: [{ path: 'tokens.css', sha: sha(2), size: 7 }] });
    await app.inject({ method: 'POST', url: '/api/projects/GHD/design/sync', cookies });
    expect((await get('')).json<DesignList>().drafts).toEqual([]);
  });

  it('zeigt den Entwurf eines Ticket-Branches ohne Merge', async () => {
    vi.spyOn(reader, 'snapshot').mockImplementation(async (_p, ref) => ({
      commit: 'c0ffee',
      files: ref === 'HIVE-1-x' ? [{ path: 'P-09-neu.html', sha: sha(1), size: 8 }] : [],
    }));
    const list = (await get('?ref=HIVE-1-x')).json<DesignList>();
    expect(list.drafts.map((d) => d.id)).toEqual(['P-09']);
    expect(list.stand).toMatchObject({ source: 'github', ref: 'HIVE-1-x' });
    expect((await get('')).json<DesignList>().drafts).toEqual([]);
    const html = await get('/draft?path=P-09-neu.html&ref=HIVE-1-x');
    expect(html.json<{ html: string }>().html).toBe('<p>A</p>');
  });

  it('weist ungültige Branch-Namen ab', async () => {
    expect((await get('?ref=..%2Fx')).statusCode).toBe(400);
  });

  it('fällt bei Fehlern auf den Rechner zurück und stürzt nicht ab', async () => {
    vi.spyOn(reader, 'snapshot').mockRejectedValue(new RepoReadError('Das GitHub-Rate-Limit ist erreicht'));
    const sync = await app.inject({ method: 'POST', url: '/api/projects/GHD/design/sync', cookies });
    expect(sync.statusCode).toBe(201);
    const list = (await get('')).json<DesignList>();
    expect(list.stand).toMatchObject({ source: 'machine', fallbackReason: 'Das GitHub-Rate-Limit ist erreicht' });
  });

  it('fällt bei einem Netzfehler (kein RepoReadError) auf den Rechner zurück', async () => {
    vi.spyOn(reader, 'snapshot').mockRejectedValue(new Error('ECONNRESET'));
    await app.inject({ method: 'POST', url: '/api/projects/GHD/design/sync', cookies });
    expect((await get('')).json<DesignList>().stand).toMatchObject({ source: 'machine', fallbackReason: 'GitHub konnte nicht gelesen werden' });
  });

  it('meldet eine Abweichung zwischen GitHub und Rechner, statt sie zu verschweigen', async () => {
    vi.spyOn(reader, 'snapshot').mockResolvedValue({ commit: 'a1', files: [{ path: 'P-01-x.html', sha: sha(1), size: 8 }] });
    await get('');
    const svc = app.get(DesignService);
    const p = await app.get(BoardService).projectByKey('GHD');
    vi.spyOn(svc as never as { projectFor: () => Promise<unknown> }, 'projectFor').mockResolvedValue({ id: p.id });
    // the machine has one different file and lacks the one GitHub delivered
    const res = await svc.sync('m1', { repoPath: '/r', files: [{ path: 'other.css', encoding: 'utf8', data: 'x' }], present: ['other.css'] });
    expect(res).toEqual({ written: 0, removed: 0 }); // GitHub stays the source
    const list = (await get('')).json<DesignList>();
    expect(list.stand).toMatchObject({ source: 'github', machineDiffers: 2 });
    expect(list.drafts.map((d) => d.id)).toEqual(['P-01']);
  });

  it('gleicht nach einem Merge (Ticket kommt in Fertig) sofort ab', async () => {
    const snap = vi.spyOn(reader, 'snapshot').mockResolvedValue({ commit: 'm1', files: [] });
    await get('');
    expect(snap).toHaveBeenCalledTimes(1);
    await get(''); // within a minute: no second call
    expect(snap).toHaveBeenCalledTimes(1);
    const svc = app.get(DesignService);
    const board = app.get(BoardService);
    const p = await board.projectByKey('GHD');
    const cols = await board.columnsOf(p.id);
    const done = cols.find((c) => isDoneColumn(c.name))!;
    await svc.onEvent({ name: 'ticket.entered', data: { ticketId: 't', projectId: p.id, columnId: cols.find((c) => !isDoneColumn(c.name))!.id } });
    expect(snap).toHaveBeenCalledTimes(1);
    await svc.onEvent({ name: 'ticket.entered', data: { ticketId: 't', projectId: p.id, columnId: done.id } });
    expect(snap).toHaveBeenCalledTimes(2);
    await svc.onEvent({ name: 'ticket.deleted', data: { id: 't', projectId: p.id } });
    await svc.onEvent({ name: 'ticket.entered', data: { ticketId: 't', projectId: 'unbekannt', columnId: done.id } });
  });
});
