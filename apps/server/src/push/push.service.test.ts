import { createECDH, randomBytes } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PUSH_PREFS, PushSubscribeInputSchema } from '@ab/shared';
import { createTestDb } from '../db/test-db';
import { appSettings } from '../db/schema';
import type { Db } from '../db/db';
import type { AppConfig } from '../config';
import { LIMIT_DEBOUNCE_MS, PushService } from './push.service';
import { PushController } from './push.controller';

const config = { appSecret: 'x'.repeat(40) } as AppConfig;
const payload = { title: 'T', body: 'B', url: '/', tag: 't' };

function device(name: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://push.example.com/${name}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  };
}

describe('PushService', () => {
  let db: Db;
  let fetcher: ReturnType<typeof vi.fn>;
  let svc: PushService;
  const make = () => new PushService(db, config, fetcher as unknown as typeof fetch);

  beforeEach(async () => {
    db = await createTestDb();
    fetcher = vi.fn(async () => new Response(null, { status: 201 }));
    svc = make();
    await svc.onModuleInit();
  });
  afterEach(() => vi.useRealTimers());

  it('erzeugt VAPID-Schlüssel beim ersten Start, speichert sie verschlüsselt und behält sie', async () => {
    const key = await svc.publicKey();
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, 'vapidKeysEnc'));
    expect(JSON.stringify(row!.value)).not.toContain('PRIVATE KEY');
    const again = make();
    await again.onModuleInit();
    expect(await again.publicKey()).toBe(key);
  });

  it('erzeugt neue Schlüssel und verwirft Abos, wenn die gespeicherten nicht lesbar sind', async () => {
    await svc.subscribe(device('a'));
    const key = await svc.publicKey();
    const other = new PushService(db, { appSecret: 'y'.repeat(40) } as AppConfig, fetcher as unknown as typeof fetch);
    await other.onModuleInit();
    expect(await other.publicKey()).not.toBe(key);
    expect((await other.state(device('a').endpoint)).subscribed).toBe(false);
  });

  it('legt ein Abo an (alle Arten an), erkennt Duplikate und behält die Schalter', async () => {
    const d = device('a');
    expect(await svc.subscribe(d)).toEqual({ subscribed: true, prefs: DEFAULT_PUSH_PREFS });
    await svc.setPrefs(d.endpoint, { ...DEFAULT_PUSH_PREFS, failed: false });
    await svc.subscribe(d);
    expect((await svc.state(d.endpoint)).prefs.failed).toBe(false);
    await svc.notify('question', payload);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('meldet ab; unbekannte Geräte sind nicht angemeldet', async () => {
    const d = device('a');
    await svc.subscribe(d);
    await svc.unsubscribe(d.endpoint);
    await svc.unsubscribe(d.endpoint);
    expect(await svc.state(d.endpoint)).toEqual({ subscribed: false, prefs: DEFAULT_PUSH_PREFS });
    expect((await svc.state(undefined)).subscribed).toBe(false);
    await expect(svc.setPrefs(d.endpoint, DEFAULT_PUSH_PREFS)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sendet nur an Geräte, die die Art eingeschaltet haben', async () => {
    const a = device('a');
    const b = device('b');
    await svc.subscribe(a);
    await svc.subscribe(b);
    await svc.setPrefs(b.endpoint, { ...DEFAULT_PUSH_PREFS, approval: false });
    await svc.notify('approval', payload);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]![0]).toBe(a.endpoint);
    const init = fetcher.mock.calls[0]![1] as RequestInit & { headers: Record<string, string> };
    expect(init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(init.headers.Authorization).toMatch(/^vapid t=.+, k=.+$/);
  });

  it('sendet nichts ohne Abos', async () => {
    await svc.notify('ready', payload);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('entfernt Abos bei 404 und 410, andere Fehler und Ausnahmen lassen sie stehen', async () => {
    const gone = device('gone');
    const missing = device('missing');
    const bad = device('bad');
    const down = device('down');
    for (const d of [gone, missing, bad, down]) await svc.subscribe(d);
    fetcher.mockImplementation(async (url: string) => {
      if (url.endsWith('gone')) return new Response(null, { status: 410 });
      if (url.endsWith('missing')) return new Response(null, { status: 404 });
      if (url.endsWith('bad')) return new Response(null, { status: 500 });
      throw new Error('netz');
    });
    await svc.notify('failed', payload);
    expect((await svc.state(gone.endpoint)).subscribed).toBe(false);
    expect((await svc.state(missing.endpoint)).subscribed).toBe(false);
    expect((await svc.state(bad.endpoint)).subscribed).toBe(true);
    expect((await svc.state(down.endpoint)).subscribed).toBe(true);
  });

  it('wirft nie, auch wenn die Datenbank ausfällt', async () => {
    const broken = new PushService({ select: () => { throw new Error('db'); } } as unknown as Db, config, fetcher as unknown as typeof fetch);
    await expect(broken.notify('failed', payload)).resolves.toBeUndefined();
  });

  it('entprellt Limit-Meldungen', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
    await svc.subscribe(device('a'));
    await svc.notify('limit', payload);
    await svc.notify('limit', payload);
    await svc.notify('failed', payload);
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + LIMIT_DEBOUNCE_MS + 1);
    await svc.notify('limit', payload);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('nimmt nur https-Endpunkte an', () => {
    const d = device('a');
    expect(PushSubscribeInputSchema.safeParse({ ...d, endpoint: 'http://push.example.com/a' }).success).toBe(false);
    expect(PushSubscribeInputSchema.safeParse(d).success).toBe(true);
  });

  it('Controller reicht an den Dienst durch', async () => {
    const c = new PushController(svc);
    const d = device('c');
    expect((await c.key()).publicKey).toBe(await svc.publicKey());
    expect((await c.subscribe(d)).subscribed).toBe(true);
    expect((await c.state(d.endpoint)).subscribed).toBe(true);
    expect((await c.state('kaputt')).subscribed).toBe(false);
    expect((await c.prefs({ endpoint: d.endpoint, prefs: { ...DEFAULT_PUSH_PREFS, limit: false } })).prefs.limit).toBe(false);
    await c.unsubscribe({ endpoint: d.endpoint });
    expect((await c.state(d.endpoint)).subscribed).toBe(false);
  });
});
