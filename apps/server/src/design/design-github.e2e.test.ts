import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { DesignList } from '@ab/shared';
import { DESIGN_MAX_FILE_BYTES, DESIGN_MAX_FILES } from '@ab/shared';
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
});
