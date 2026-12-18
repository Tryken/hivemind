import { existsSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CONFIG, type AppConfig } from '../config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Attachment, TicketDetail } from '@ab/shared';
import { createTestApp, multipart, signIn } from '../test-utils';
import { AttachmentsService, safeFileName } from './attachments.service';
import { encode, pngSize } from './thumbnail';

describe('attachments', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Cozy', key: 'CBS' }, cookies });
    await app.inject({ method: 'POST', url: '/api/projects/CBS/tickets', payload: { title: 'Shop' }, cookies });
  });
  afterEach(() => app.close());

  const upload = (name: string, type: string, data = Buffer.from('PNGDATA')) =>
    app.inject({ method: 'POST', url: '/api/tickets/CBS-1/attachments', cookies, ...multipart(name, type, data) });

  it('stores an upload, lists it on the ticket and serves images inline', async () => {
    const res = await upload('shop neu.png', 'image/png');
    expect(res.statusCode).toBe(201);
    const a = res.json<Attachment>();
    expect(a).toMatchObject({ fileName: 'shop neu.png', mimeType: 'image/png', sizeBytes: 7 });
    const detail = (await app.inject({ method: 'GET', url: '/api/tickets/CBS-1', cookies })).json<TicketDetail>();
    expect(detail.attachments.map((x) => x.id)).toEqual([a.id]);
    const file = await app.inject({ method: 'GET', url: `/api/attachments/${a.id}`, cookies });
    expect(file.body).toBe('PNGDATA');
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-disposition']).toMatch(/^inline/);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
  });

  it('HIVE-179: makes a thumbnail (max 320 px, smaller) and notifies about the screenshot', async () => {
    const rgba = Buffer.alloc(900 * 500 * 4);
    let seed = 12345;
    for (let i = 0; i < rgba.length; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      rgba[i] = (seed >> 16) & 255;
    }
    const big = encode(900, 500, rgba);
    const a = (await upload('shot.png', 'image/png', big)).json<Attachment>();
    expect(a.hasThumbnail).toBe(true);
    const thumb = await app.inject({ method: 'GET', url: `/api/attachments/${a.id}/thumbnail`, cookies });
    expect(thumb.statusCode).toBe(200);
    const body = thumb.rawPayload;
    expect(pngSize(body)!.width).toBeLessThanOrEqual(320);
    expect(body.length).toBeLessThan(big.length);
    const list = (await app.inject({ method: 'GET', url: '/api/notifications', cookies })).json<{ kind: string; ticketKey: string }[]>();
    expect(list.some((n) => n.kind === 'screenshot' && n.ticketKey === 'CBS-1')).toBe(true);
  });

  it('HIVE-179: no thumbnail for files that are not PNGs', async () => {
    const a = (await upload('x.png', 'image/png')).json<Attachment>();
    expect(a.hasThumbnail).toBe(false);
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${a.id}/thumbnail`, cookies })).statusCode).toBe(404);
  });

  it('removes the files when the ticket is deleted', async () => {
    const a = (await upload('weg.png', 'image/png')).json<Attachment>();
    expect((await app.inject({ method: 'DELETE', url: '/api/tickets/CBS-1', cookies })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${a.id}`, cookies })).statusCode).toBe(404);
    const dir = join(app.get(CONFIG).dataDir, 'attachments');
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });

  it('forces risky types to download', async () => {
    const a = (await upload('x.svg', 'image/svg+xml', Buffer.from('<svg onload=alert(1)>'))).json<Attachment>();
    const file = await app.inject({ method: 'GET', url: `/api/attachments/${a.id}`, cookies });
    expect(file.headers['content-type']).toBe('application/octet-stream');
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('says why an attachment could not be stored instead of a bare server error, and recovers afterwards', async () => {
    const cfg = app.get<AppConfig>(CONFIG);
    const healthy = cfg.dataDir;
    const blocker = join(healthy, 'blocker');
    await writeFile(blocker, 'x'); // a file where a folder is needed: the write below it fails
    cfg.dataDir = join(blocker, 'data');
    try {
      const res = await upload('shot.png', 'image/png');
      expect(res.statusCode).toBe(500);
      expect(res.json<{ message: string }>().message).toMatch(/^Anhang konnte nicht gespeichert werden: /);
      const detail = (await app.inject({ method: 'GET', url: '/api/tickets/CBS-1', cookies })).json<TicketDetail>();
      expect(detail.attachments).toEqual([]); // no row for a file that was never written
    } finally {
      cfg.dataDir = healthy;
    }
    expect((await upload('shot.png', 'image/png')).statusCode).toBe(201);
  });

  it('rejects requests without a file, unknown ids and anonymous downloads', async () => {
    const empty = await app.inject({
      method: 'POST',
      url: '/api/tickets/CBS-1/attachments',
      cookies,
      payload: Buffer.from('--b--\r\n'),
      headers: { 'content-type': 'multipart/form-data; boundary=b' },
    });
    expect(empty.statusCode).toBeGreaterThanOrEqual(400);
    expect(
      (await app.inject({ method: 'GET', url: '/api/attachments/00000000-0000-0000-0000-000000000000', cookies }))
        .statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/attachments/not-a-uuid', cookies })).statusCode).toBe(400);
    const a = (await upload('a.txt', 'text/plain')).json<Attachment>();
    expect((await app.inject({ method: 'GET', url: `/api/attachments/${a.id}` })).statusCode).toBe(401);
  });

  it('refuses oversized files at the service', async () => {
    await expect(
      app
        .get(AttachmentsService)
        .add('CBS-1', { fileName: 'big.bin', mimeType: '', data: Buffer.alloc(20 * 1024 * 1024 + 1) }),
    ).rejects.toMatchObject({ status: 413 });
    const a = await app.get(AttachmentsService).add('CBS-1', { fileName: 'x', mimeType: '', data: Buffer.from('1') });
    expect(a.mimeType).toBe('application/octet-stream');
  });

  it('lists metadata only for tickets of the own project', async () => {
    const a = (await upload('s.png', 'image/png')).json<Attachment>();
    const project = (await app.inject({ method: 'GET', url: '/api/projects/CBS/board', cookies })).json<{
      project: { id: string };
    }>().project;
    const svc = app.get(AttachmentsService);
    const list = await svc.listForProject(project.id, 'cbs-1');
    expect(list).toEqual([
      { id: a.id, ticket: 'CBS-1', fileName: 's.png', mimeType: 'image/png', ref: `attachment:CBS-1/${a.id}` },
    ]);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Other', key: 'OTH' }, cookies });
    const other = (await app.inject({ method: 'GET', url: '/api/projects/OTH/board', cookies })).json<{
      project: { id: string };
    }>().project;
    await expect(svc.listForProject(other.id, 'CBS-1')).rejects.toMatchObject({ status: 404 });
    await expect(svc.listForProject(project.id, 'CBS-99')).rejects.toMatchObject({ status: 404 });
  });

  describe('HIVE-241: image endpoint', () => {
    const noise = (w: number, h: number) => {
      const rgba = Buffer.alloc(w * h * 4);
      let seed = 777;
      for (let i = 0; i < rgba.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        rgba[i] = (seed >> 16) & 255;
      }
      return encode(w, h, rgba);
    };
    const img = (id: string, q = '', key = 'CBS-1') =>
      app.inject({ method: 'GET', url: `/api/tickets/${key}/attachments/${id}/image${q}`, cookies });

    it('scales a large PNG (> 2 MB) to 1024 px and <= 1 MB', async () => {
      const big = noise(2000, 1200);
      expect(big.length).toBeGreaterThan(2 * 1024 * 1024);
      const a = (await upload('big.png', 'image/png', big)).json<Attachment>();
      const res = await img(a.id);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.rawPayload.length).toBeLessThanOrEqual(1024 * 1024);
      expect(pngSize(res.rawPayload)!.width).toBeLessThanOrEqual(1024);
    }, 60_000);

    it('honours maxEdge and serves small images unchanged', async () => {
      const small = noise(40, 30);
      const a = (await upload('s.png', 'image/png', small)).json<Attachment>();
      expect((await img(a.id)).rawPayload.equals(small)).toBe(true);
      const res = await img(a.id, '?maxEdge=20');
      expect(pngSize(res.rawPayload)).toEqual({ width: 20, height: 15 });
      expect((await img(a.id, '?maxEdge=abc')).statusCode).toBe(400);
    });

    it('serves a small JPEG as is and rejects a JPEG over 1 MB', async () => {
      const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      const a = (await upload('f.jpg', 'image/jpeg', jpg)).json<Attachment>();
      const res = await img(a.id);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.rawPayload.equals(jpg)).toBe(true);
      const huge = (await upload('h.jpg', 'image/jpeg', Buffer.alloc(1024 * 1024 + 1))).json<Attachment>();
      expect((await img(huge.id)).statusCode).toBe(413);
    });

    it('errors cleanly for non-images, broken PNGs, unknown tickets and foreign attachments', async () => {
      const txt = (await upload('a.txt', 'text/plain', Buffer.from('hi'))).json<Attachment>();
      expect((await img(txt.id)).statusCode).toBe(415);
      const bad = (await upload('b.png', 'image/png')).json<Attachment>();
      expect((await img(bad.id)).statusCode).toBe(415);
      expect((await img(bad.id, '', 'CBS-99')).statusCode).toBe(404);
      await app.inject({ method: 'POST', url: '/api/projects/CBS/tickets', payload: { title: 'Zwei' }, cookies });
      expect((await img(bad.id, '', 'CBS-2')).statusCode).toBe(404);
      expect((await img('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    });

    it('gives no access without a user session (agents, machine tokens)', async () => {
      const a = (await upload('s.png', 'image/png', noise(40, 30))).json<Attachment>();
      const res = await app.inject({
        method: 'GET',
        url: `/api/tickets/CBS-1/attachments/${a.id}/image`,
        headers: { authorization: 'Bearer hm_mt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
      });
      expect([401, 403]).toContain(res.statusCode);
    });
  });

  it('sanitises file names', () => {
    expect(safeFileName('../../etc/passwd')).toBe('__.._etc_passwd');
    expect(safeFileName('Größe ok.png')).toBe('Größe ok.png');
    expect(safeFileName('')).toBe('datei');
  });
});
