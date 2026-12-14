import { join, resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { DesignList } from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { machines } from '../db/schema';
import { MachinesService } from '../machines/machines.service';
import { createTestApp, multipart, signIn } from '../test-utils';
import { createHash } from 'node:crypto';
import { DesignService, inlineStyles, insideRoot, samePath, writeFailure } from './design.service';

const file = (path: string, data: string, encoding: 'utf8' | 'base64' = 'utf8') => ({ path, data, encoding });
const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('design', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  let machineId: string;
  let other: string;
  const sync = (id: string, params: unknown) => app.get(MachinesService).handleRequest(id, 'design.sync', params);
  const get = (url: string) => app.inject({ method: 'GET', url: `/api/projects/DSG/design${url}`, cookies });

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    const db = app.get<Db>(DB);
    const [m] = await db.insert(machines).values({ name: 'PC', tokenHash: 'h1' }).returning();
    const [o] = await db.insert(machines).values({ name: 'Anderer', tokenHash: 'h2' }).returning();
    machineId = m!.id;
    other = o!.id;
    await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Design', key: 'DSG', machineId, repoPath: 'D:/repo' },
      cookies,
    });
  });
  afterEach(() => app.close());

  const base = {
    repoPath: 'D:/repo',
    files: [
      file('P-02-board.html', '<html><link rel="stylesheet" href="tokens.css"><p>Board</p></html>'),
      file('P-02-board.png', b64('PNG'), 'base64'),
      file('tokens.css', ':root{--a:1}'),
      file('tokens.json', '{"a":1}'),
      file('Start.html', '<p>x</p>'),
    ],
    present: ['P-02-board.html', 'P-02-board.png', 'tokens.css', 'tokens.json', 'Start.html'],
  };

  it('syncs, lists drafts with preview, serves tokens and removes vanished files', async () => {
    expect(await sync(machineId, base)).toEqual({ written: 5, removed: 0 });
    const list = (await get('')).json<DesignList>();
    expect(list.syncedAt).toBeTruthy();
    expect(list.drafts.map((d) => [d.id, d.name])).toEqual([
      ['P-02', 'board'],
      ['Start', 'Start'],
    ]);
    expect(list.drafts[0]!.previewUrl).toContain('P-02-board.png');
    expect(list.drafts[1]!.previewUrl).toBeNull();
    const img = await app.inject({ method: 'GET', url: list.drafts[0]!.previewUrl!, cookies });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.body).toBe('PNG');
    expect((await get('/tokens')).json()).toEqual({ json: '{"a":1}', css: ':root{--a:1}' });
    const html = (await get('/draft?path=P-02-board.html')).json<{ html: string }>().html;
    expect(html).toContain('<style>:root{--a:1}</style>');
    expect(html).not.toContain('<link');

    expect(await sync(machineId, { ...base, files: [], present: ['P-02-board.html', 'tokens.css'] })).toEqual({
      written: 0,
      removed: 3,
    });
    expect((await get('')).json<DesignList>().drafts.map((d) => d.id)).toEqual(['P-02']);
    expect((await get('/tokens')).json()).toEqual({ json: null, css: ':root{--a:1}' });
  });

  it('HIVE-105: matches Windows path spellings and reports a manifest of what it really has', async () => {
    const manifest = (id: string, params: unknown) => app.get(MachinesService).handleRequest(id, 'design.manifest', params);
    expect(await manifest(machineId, { repoPath: 'd:\\Repo\\' })).toEqual({ files: {} });
    expect(await sync(machineId, { ...base, repoPath: 'D:\\repo' })).toEqual({ written: 5, removed: 0 });
    const m = (await manifest(machineId, { repoPath: 'D:/repo' })) as { files: Record<string, string> };
    expect(Object.keys(m.files).sort()).toEqual(['P-02-board.html', 'P-02-board.png', 'Start.html', 'tokens.css', 'tokens.json']);
    expect(m.files['tokens.css']).toBe(createHash('sha256').update(':root{--a:1}').digest('hex'));
    await expect(manifest(machineId, {})).rejects.toThrow('repoPath fehlt');
    await expect(manifest(machineId, null)).rejects.toThrow('repoPath fehlt');
    await expect(manifest(other, { repoPath: 'D:/repo' })).rejects.toThrow('Kein Projekt');
    expect(samePath('/home/x/', '/home/x')).toBe(true);
    expect(samePath('/home/X', '/home/x')).toBe(false); // case only folds for drive-letter paths
  });

  it('HIVE-105: shows file count and the reason of a failed manual sync until a sync succeeds', async () => {
    const post = () => app.inject({ method: 'POST', url: '/api/projects/DSG/design/sync', cookies });
    expect((await post()).json()).toEqual({ ok: false, error: 'Der Rechner des Projekts ist offline' });
    expect((await get('')).json<DesignList>()).toMatchObject({ fileCount: 0, syncError: 'Der Rechner des Projekts ist offline' });
    await sync(machineId, base);
    expect((await get('')).json<DesignList>()).toMatchObject({ fileCount: 5, syncError: null });
  });

  it('HIVE-105: lists the repos of the machine and reports the sync state for the connector', async () => {
    const svc = app.get(DesignService);
    const r = await svc.repos(machineId);
    expect(r.repos.map((x) => x.repoPath)).toContain('D:/repo');
    expect(r.repos.every((x) => typeof x.baseBranch === 'string' && x.baseBranch.length > 0)).toBe(true);
    expect((await svc.repos(other)).repos).toEqual([]);
    await sync(machineId, base);
    expect(await svc.status('DSG')).toMatchObject({ fileCount: 5, syncError: null });
  });

  it('a server that cannot write says so: the sync fails loudly, the page shows the reason, the next success clears it', async () => {
    const cfg = app.get<AppConfig>(CONFIG);
    const svc = app.get(DesignService);
    const healthy = cfg.dataDir;
    const blocker = join(healthy, 'blocker');
    await writeFile(blocker, 'x'); // a file where a folder is needed: every write below it fails
    cfg.dataDir = join(blocker, 'data');
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      await expect(sync(machineId, base)).rejects.toThrow();
      expect(await svc.probeDataDir()).toBe(false);
      expect(log.mock.calls.some((c) => String(c[0]).includes('Datenordner nicht beschreibbar'))).toBe(true);
      expect((await get('')).json<DesignList>()).toMatchObject({ syncedAt: null, fileCount: 0, syncError: expect.any(String) });
      expect((await svc.status('DSG')).syncError).toBeTruthy();
    } finally {
      log.mockRestore();
      cfg.dataDir = healthy;
    }
    expect(await svc.probeDataDir()).toBe(true);
    await sync(machineId, base);
    expect((await get('')).json<DesignList>()).toMatchObject({ fileCount: 5, syncError: null });
  });

  it('writeFailure names the folder for permission errors and passes other errors through', () => {
    expect(writeFailure(Object.assign(new Error('x'), { code: 'EACCES' }), '/app/data')).toContain('/app/data');
    expect(writeFailure(Object.assign(new Error('x'), { code: 'EPERM' }), '/d')).toContain('EPERM');
    expect(writeFailure(new Error('boom'), '/d')).toBe('boom');
    expect(writeFailure('text', '/d')).toBe('text');
    expect(writeFailure(null, '/d')).toBe('null');
  });

  it('rejects traversal, bad extensions, bad shapes, foreign machines and oversize', async () => {
    const bad = (path: string) => sync(machineId, { ...base, files: [file(path, 'x')] });
    for (const p of ['../x.html', 'a/../../x.html', '/etc/x.html', 'a\\b.html', 'x.exe', 'x', '.env.html', 'a//b.html', 'x.html.'])
      await expect(bad(p)).rejects.toThrow();
    await expect(sync(machineId, { repoPath: 1 })).rejects.toThrow();
    await expect(sync(other, base)).rejects.toThrow('Kein Projekt');
    await expect(sync(machineId, { ...base, repoPath: 'D:/anders' })).rejects.toThrow('Kein Projekt');
    await expect(sync(machineId, { ...base, files: [file('big.html', 'x'.repeat(2_000_001))] })).rejects.toThrow('zu groß');
    const big = Array.from({ length: 5 }, (_, i) => file(`b${i}.html`, 'x'.repeat(1_900_000)));
    await expect(sync(machineId, { ...base, files: big })).rejects.toThrow('Sync-Paket');
    expect((await get('')).json<DesignList>().drafts).toEqual([]);
  });

  it('guards the read endpoints', async () => {
    await sync(machineId, base);
    expect((await get('/draft?path=../x.html')).statusCode).toBe(400);
    expect((await get('/draft?path=tokens.css')).statusCode).toBe(400);
    expect((await get('/draft')).statusCode).toBe(400);
    expect((await get('/draft?path=Weg.html')).statusCode).toBe(404);
    expect((await get('/file?path=tokens.json')).statusCode).toBe(400);
    expect((await get('/file?path=Weg.png')).statusCode).toBe(404);
    expect((await get('/file?path=../x.png')).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/projects/DSG/design' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/projects/NOPE/design', cookies })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: '/api/projects/DSG/design/tokens', cookies, payload: {} })).statusCode).toBe(404);
  });

  it('stores screenshots next to the draft and serves them safely', async () => {
    await sync(machineId, base);
    const post = (draft: string, name: string, type: string, data = Buffer.from('IMG')) =>
      app.inject({ method: 'POST', url: `/api/projects/DSG/design/${draft}/screenshots`, cookies, ...multipart(name, type, data) });
    expect((await post('P-02', 'umsetzung.png', 'image/png')).statusCode).toBe(201);
    expect((await post('P-02', 'ohne-endung', 'image/webp')).statusCode).toBe(201);
    expect((await post('P-02', 'x.svg', 'image/svg+xml')).statusCode).toBe(400);
    expect((await post('..', 'x.png', 'image/png')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await post('a..b', 'x.png', 'image/png')).statusCode).toBe(400);
    expect((await post('P-02', 'gross.png', 'image/png', Buffer.alloc(10_000_001))).statusCode).toBe(413);
    const empty = await app.inject({
      method: 'POST',
      url: '/api/projects/DSG/design/P-02/screenshots',
      cookies,
      payload: Buffer.from('--b--\r\n'),
      headers: { 'content-type': 'multipart/form-data; boundary=b' },
    });
    expect(empty.statusCode).toBeGreaterThanOrEqual(400);

    const shots = (await get('')).json<DesignList>().drafts[0]!.screenshots;
    expect(shots.map((s) => s.name).sort()).toEqual(['ohne-endung.webp', 'umsetzung.png']);
    const res = await app.inject({ method: 'GET', url: shots.find((s) => s.name === 'umsetzung.png')!.url, cookies });
    expect(res.body).toBe('IMG');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    for (const n of ['nope.png', 'x.html', '..%2F..%2Fx.png'])
      expect((await get(`/P-02/screenshots/${n}`)).statusCode).toBe(404);
  });

  it('inlineStyles and insideRoot handle external, missing and unsafe references', async () => {
    const html = '<link rel="stylesheet" href="https://x.test/a.css"><link rel="stylesheet" href="../x.css"><link rel="stylesheet" href="nope.css"><link rel="stylesheet">';
    expect(await inlineStyles(html, 'sub', resolve('/tmp/none'))).toBe('');
    expect(() => insideRoot(resolve('/tmp/root'), '../x.html')).toThrow();
    // a path that passes the whitelist but resolves outside the root (defence in depth)
    expect(() => insideRoot(resolve('/tmp/root'), 'a/b.html')).not.toThrow();
  });
});
