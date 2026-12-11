import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { UPDATE_REQUIRES_IDLE } from '@ab/shared';
import { compareSemver, parseSemver } from './semver';
import { GithubVersionChecker } from './github-version-checker';
import { UpdateService } from './update.service';
import { isBlockedAddress, maskWebhook, validateWebhookUrl, WebhookUpdateTrigger } from './webhook-update-trigger';
import { decrypt } from '../common/crypto';
import { QueueService } from '../runs/queue.service';
import { createTestDb } from '../db/test-db';
import { appSettings } from '../db/schema';
import type { AppConfig } from '../config';

const SECRET = 'test-secret-test-secret-test-secret-123';
const config = { version: '1.2.0', appSecret: SECRET } as AppConfig;

describe('semver', () => {
  it('parses and compares', () => {
    expect(parseSemver('v1.2.3-rc.1+b5')).toEqual({ core: [1, 2, 3], pre: ['rc', '1'] });
    expect(parseSemver('1.2')).toBeNull();
    expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
    expect(compareSemver('v2.0.0', '2.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareSemver('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareSemver('1.0.0-rc.2', '1.0.0-rc.10')).toBe(-1);
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1);
    expect(compareSemver('1.0.0-alpha.1', '1.0.0-alpha')).toBe(1);
    expect(compareSemver('1.0.0-1', '1.0.0-a')).toBe(-1);
    expect(compareSemver('1.0.0-a', '1.0.0-1')).toBe(1);
    expect(compareSemver('1.0.0-a', '1.0.0-b')).toBe(-1);
    expect(compareSemver('1.0.0-b', '1.0.0-a')).toBe(1);
    expect(compareSemver('1.0.0-a', '1.0.0-a')).toBe(0);
    expect(compareSemver('x', '1.0.0')).toBeNull();
  });
});

describe('GithubVersionChecker', () => {
  const json = (status: number, body: unknown) => async () =>
    ({ ok: status < 400, status, json: async () => body }) as Response;
  const check = (f: typeof fetch, pre = false) => new GithubVersionChecker('o/r', f).latest(pre);

  it('picks the highest version, pre-releases only for a pre-release server, never drafts', async () => {
    const list = [
      { tag_name: 'v0.1.0-dev.9', prerelease: true },
      { tag_name: 'v0.1.0-dev.10', prerelease: true },
      { tag_name: 'v0.2.0-dev.1', prerelease: true, draft: true },
      { tag_name: 'v0.0.9' },
      { tag_name: 'nightly' },
      { name: 'ohne tag' },
    ];
    expect(await check(json(200, list) as never, true)).toEqual({ ok: true, version: '0.1.0-dev.10' });
    expect(await check(json(200, list) as never)).toEqual({ ok: true, version: '0.0.9' });
    expect(await check(json(200, list.slice(0, 2)) as never)).toEqual({ ok: false, error: 'no_release' });
    expect(await check(json(200, [{ tag_name: 'v1.3.0' }, { tag_name: 'v1.2.0' }]) as never)).toEqual({ ok: true, version: '1.3.0' });
    expect(await new GithubVersionChecker('o/r', json(200, [{ tag_name: 'v1.0.0' }]) as never).latest()).toEqual({ ok: true, version: '1.0.0' });
  });

  it('maps failures to a status instead of throwing', async () => {
    expect(await check(json(403, {}) as never)).toEqual({ ok: false, error: 'rate_limit' });
    expect(await check(json(429, {}) as never)).toEqual({ ok: false, error: 'rate_limit' });
    expect(await check(json(404, {}) as never)).toEqual({ ok: false, error: 'no_release' });
    expect(await check(json(500, {}) as never)).toEqual({ ok: false, error: 'network' });
    expect(await check(json(200, [{ tag_name: 'nightly' }]) as never)).toEqual({ ok: false, error: 'no_release' });
    expect(await check(json(200, {}) as never)).toEqual({ ok: false, error: 'invalid_response' });
    expect(await check((async () => Promise.reject(new Error('down'))) as never)).toEqual({
      ok: false,
      error: 'network',
    });
    const badJson = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error('x');
        },
      }) as unknown as Response) as never;
    expect(await check(badJson)).toEqual({ ok: false, error: 'invalid_response' });
  });
});

describe('webhook url rules', () => {
  it('blocks link-local and metadata, allows private ranges', () => {
    for (const a of ['169.254.169.254', '169.254.0.1', 'fe80::1', 'fd00:ec2::254', '[fd00:ec2::254]', '::ffff:169.254.169.254'])
      expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ['192.168.1.10', '10.0.0.5', '127.0.0.1', '::1', 'portainer.lan', '8.8.8.8'])
      expect(isBlockedAddress(a), a).toBe(false);
  });

  it('accepts only http(s) and rejects without echoing the value', () => {
    expect(validateWebhookUrl('http://192.168.1.2:9000/api/stacks/webhooks/abc').host).toBe('192.168.1.2:9000');
    for (const bad of ['ftp://x/y', 'file:///etc/passwd', 'nonsense', 'http://169.254.169.254/latest', 'http://[fd00:ec2::254]/']) {
      try {
        validateWebhookUrl(bad);
        throw new Error('should have failed');
      } catch (e) {
        expect((e as { getStatus(): number }).getStatus()).toBe(400);
        expect((e as Error).message).not.toContain(bad);
      }
    }
  });

  it('masks to host plus ellipsis', () => {
    expect(maskWebhook(new URL('https://user:pw@host.lan:9443/api/webhooks/secret?x=1'))).toBe('host.lan:9443…');
  });
});

describe('WebhookUpdateTrigger', () => {
  const make = async (fetcher: typeof fetch, addresses: string[] = ['192.168.1.5']) => {
    const db = await createTestDb();
    const trigger = new WebhookUpdateTrigger(db, config, fetcher, async () => addresses);
    return { db, trigger };
  };
  const URL_SECRET = 'https://portainer.lan/api/webhooks/very-secret-token';

  it('stores encrypted, exposes only configured + masked value, removes again', async () => {
    const { db, trigger } = await make(vi.fn() as never);
    expect(await trigger.settings()).toEqual({ webhookConfigured: false, webhookMasked: null });
    const s = await trigger.configure(URL_SECRET);
    expect(s).toEqual({ webhookConfigured: true, webhookMasked: 'portainer.lan…' });
    expect(JSON.stringify(s)).not.toContain('very-secret-token');
    const [row] = await db.select().from(appSettings);
    expect(JSON.stringify(row)).not.toContain('very-secret-token');
    expect(decrypt(row!.value as string, SECRET)).toBe(URL_SECRET);
    expect(await trigger.configure(null)).toEqual({ webhookConfigured: false, webhookMasked: null });
    expect(await trigger.configure('')).toEqual({ webhookConfigured: false, webhookMasked: null });
  });

  it('treats an unreadable stored value (APP_SECRET changed) as not configured', async () => {
    const { db, trigger } = await make(vi.fn() as never);
    await trigger.configure(URL_SECRET);
    const other = new WebhookUpdateTrigger(db, { ...config, appSecret: 'another-secret-another-secret-12345' }, vi.fn() as never, async () => []);
    expect((await other.settings()).webhookConfigured).toBe(false);
  });

  it('posts once with timeout, no redirect, no body; ok on 2xx', async () => {
    const fetcher = vi.fn(async () => ({ status: 204 }) as Response);
    const { trigger } = await make(fetcher as never);
    await trigger.configure(URL_SECRET);
    expect(await trigger.trigger()).toEqual({ result: 'ok' });
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe(URL_SECRET);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports only the HTTP status on errors', async () => {
    const { trigger } = await make((async () => ({ status: 502 }) as Response) as never);
    await trigger.configure(URL_SECRET);
    expect(await trigger.trigger()).toEqual({ result: 'error', httpStatus: 502 });
  });

  it('distinguishes timeout from other failures, without leaking the url', async () => {
    const timeout = Object.assign(new Error(`timeout ${URL_SECRET}`), { name: 'TimeoutError' });
    const a = await make((async () => Promise.reject(timeout)) as never);
    await a.trigger.configure(URL_SECRET);
    const r1 = await a.trigger.trigger();
    expect(r1).toEqual({ result: 'timeout' });

    const b = await make((async () => Promise.reject(new Error(`boom ${URL_SECRET}`))) as never);
    await b.trigger.configure(URL_SECRET);
    const r2 = await b.trigger.trigger();
    expect(r2).toEqual({ result: 'error', httpStatus: null });
    expect(JSON.stringify([r1, r2])).not.toContain('portainer');
  });

  it('does nothing when unconfigured or when the host resolves to a metadata address', async () => {
    const fetcher = vi.fn();
    const { trigger } = await make(fetcher as never);
    expect(await trigger.trigger()).toEqual({ result: 'error', httpStatus: null });
    await trigger.configure(URL_SECRET);
    const rebinding = await make(fetcher as never, ['169.254.169.254']);
    await rebinding.trigger.configure(URL_SECRET);
    expect(await rebinding.trigger.trigger()).toEqual({ result: 'error', httpStatus: null });
    await trigger.configure('http://192.168.1.2/hook'); // IP literal: no lookup needed
    fetcher.mockResolvedValue({ status: 200 });
    expect(await trigger.trigger()).toEqual({ result: 'ok' });
    await trigger.configure('http://[::1]/hook');
    expect(await trigger.trigger()).toEqual({ result: 'ok' });
  });
});

describe('UpdateService', () => {
  const make = (
    over: { running?: number; configured?: boolean; latest?: unknown; result?: unknown; auto?: boolean } = {},
  ) => {
    const order: string[] = [];
    const queue = {
      state: vi.fn(async () => ({ running: over.running ?? 0, queued: 2, pausedUntil: null })),
      pause: vi.fn(async () => void order.push('pause')),
      resumeFromUpdate: vi.fn(async () => void order.push('resume')),
    };
    const trigger = {
      name: 'x',
      settings: vi.fn(async () => ({ webhookConfigured: over.configured ?? true, webhookMasked: 'h…' })),
      configure: vi.fn(async () => ({ webhookConfigured: true, webhookMasked: 'h…' })),
      trigger: vi.fn(async () => {
        order.push('trigger');
        return over.result ?? { result: 'ok' };
      }),
    };
    const checker = { latest: vi.fn(async () => over.latest ?? { ok: true, version: '1.3.0' }) };
    let rows: { on: boolean }[] = over.auto === undefined ? [] : [{ on: over.auto }];
    const db = {
      select: () => ({ from: async () => rows }),
      insert: () => ({
        values: (v: { autoUpdate: boolean }) => ({ onConflictDoUpdate: async () => void (rows = [{ on: v.autoUpdate }]) }),
      }),
    };
    const service = new UpdateService(config, checker as never, trigger as never, queue as unknown as QueueService, db as never);
    return { service, queue, trigger, checker, order };
  };

  it('lets a pre-release server see pre-releases', async () => {
    const { service, checker } = make();
    (service as unknown as { config: { version: string } }).config = { version: '0.1.0-dev.9' };
    await service.check();
    expect(checker.latest).toHaveBeenCalledWith(true);
    (service as unknown as { config: { version: string } }).config = { version: 'kaputt' };
    await service.check();
    expect(checker.latest).toHaveBeenLastCalledWith(false);
  });

  it('starts without a result, then caches version, timestamp and error', async () => {
    const { service, checker } = make();
    expect(await service.status()).toMatchObject({ current: '1.2.0', latest: null, updateAvailable: false, checkedAt: null });
    const ok = await service.check(new Date('2026-01-01T00:00:00Z'));
    expect(checker.latest).toHaveBeenCalledWith(false); // 1.2.0 is a release: no pre-releases
    expect(ok).toMatchObject({ latest: '1.3.0', updateAvailable: true, error: null, checkedAt: '2026-01-01T00:00:00.000Z', running: 0, queued: 2 });
    checker.latest.mockResolvedValueOnce({ ok: false, error: 'rate_limit' } as never);
    expect(await service.check()).toMatchObject({ latest: '1.3.0', error: 'rate_limit' });
    checker.latest.mockResolvedValueOnce({ ok: true, version: '1.2.0' } as never);
    expect(await service.check()).toMatchObject({ updateAvailable: false, error: null });
  });

  it('auto-update: off, current, waiting, triggered, failed (HIVE-49)', async () => {
    const off = make();
    expect(await off.service.autoTick()).toBe('off');
    expect((await off.service.status()).autoUpdate).toBe(false);
    expect((await off.service.setAutoUpdate(true)).autoUpdate).toBe(true);
    expect(await make({ auto: true, configured: false }).service.autoTick()).toBe('off');
    expect(await make({ auto: true, latest: { ok: true, version: '1.2.0' } }).service.autoTick()).toBe('current');

    const busy = make({ auto: true, running: 1 });
    expect(await busy.service.autoTick()).toBe('waiting');
    expect(busy.queue.pause).toHaveBeenCalledWith(null, 'update');
    expect(busy.trigger.trigger).not.toHaveBeenCalled();

    for (const result of [{ result: 'ok' }, { result: 'timeout' }]) {
      const idle = make({ auto: true, result });
      expect(await idle.service.autoTick()).toBe('triggered');
      expect(idle.order).toEqual(['pause', 'trigger']);
    }
    const broken = make({ auto: true, result: { result: 'error', httpStatus: 500 } });
    expect(await broken.service.autoTick()).toBe('failed');
    expect(broken.order).toEqual(['pause', 'trigger', 'resume']);

    // switching it off lifts a pause it set
    expect((await busy.service.setAutoUpdate(false)).autoUpdate).toBe(false);
    expect(busy.queue.resumeFromUpdate).toHaveBeenCalled();
  });

  it('runs the auto-update timer only outside tests and stops it on shutdown', () => {
    const { service } = make();
    service.onModuleInit();
    service.onModuleDestroy();
  });

  it('delegates webhook configuration', async () => {
    const { service, trigger } = make();
    await service.configure('http://x');
    expect(trigger.configure).toHaveBeenCalledWith('http://x');
  });

  it('pauses the queue before it triggers', async () => {
    const { service, queue, order } = make();
    expect(await service.run()).toEqual({ result: 'ok' });
    expect(queue.pause).toHaveBeenCalledWith(null, 'update');
    expect(order).toEqual(['pause', 'trigger']);
  });

  it('answers 409 while agents are running and touches nothing', async () => {
    const { service, queue, trigger } = make({ running: 1 });
    await expect(service.run()).rejects.toThrowError(UPDATE_REQUIRES_IDLE);
    await expect(service.run()).rejects.toBeInstanceOf(ConflictException);
    expect(queue.pause).not.toHaveBeenCalled();
    expect(trigger.trigger).not.toHaveBeenCalled();
  });

  it('rolls the pause back when a run slipped in between check and pause', async () => {
    const { service, queue, trigger } = make();
    queue.state.mockResolvedValueOnce({ running: 0, queued: 0, pausedUntil: null } as never);
    queue.state.mockResolvedValueOnce({ running: 1, queued: 0, pausedUntil: null } as never);
    await expect(service.run()).rejects.toBeInstanceOf(ConflictException);
    expect(queue.resumeFromUpdate).toHaveBeenCalled();
    expect(trigger.trigger).not.toHaveBeenCalled();
  });

  it('refuses without a configured webhook', async () => {
    const { service, queue } = make({ configured: false });
    await expect(service.run()).rejects.toBeInstanceOf(ConflictException);
    expect(queue.pause).not.toHaveBeenCalled();
  });

  it('lifts the pause when the trigger fails', async () => {
    const result = { result: 'error', httpStatus: 500 };
    const { service, order } = make({ result });
    expect(await service.run()).toEqual(result);
    expect(order).toEqual(['pause', 'trigger', 'resume']);
  });

  it('keeps the pause on a timeout (update under way) until abort lifts it', async () => {
    const { service, order } = make({ result: { result: 'timeout' } });
    expect(await service.run()).toEqual({ result: 'timeout' });
    expect(order).toEqual(['pause', 'trigger']);
    await service.abort();
    expect(order).toEqual(['pause', 'trigger', 'resume']);
  });
});
