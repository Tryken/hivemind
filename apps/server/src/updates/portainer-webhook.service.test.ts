import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config';
import { PortainerWebhookService, UPDATE_LOCK_MS } from './portainer-webhook.service';

const URL = 'http://portainer/api/webhooks/secret-token';
const cfg = (url?: string) => ({ version: '1.0.0', portainerWebhookUrl: url }) as AppConfig;
const make = (f: unknown, url: string | undefined = URL) => new PortainerWebhookService(cfg(url), f as typeof fetch);

describe('PortainerWebhookService', () => {
  it('reports configuration and version', () => {
    expect(make(vi.fn()).info()).toEqual({ configured: true, version: '1.0.0' });
    expect(new PortainerWebhookService(cfg(), vi.fn()).info().configured).toBe(false);
  });

  it('rejects when not configured', async () => {
    await expect(new PortainerWebhookService(cfg(), vi.fn()).trigger()).rejects.toThrow('PORTAINER_WEBHOOK_URL');
  });

  it('accepts a 2xx answer', async () => {
    const f = vi.fn().mockResolvedValue({ status: 204 });
    await expect(make(f).trigger()).resolves.toEqual({ accepted: true, restarting: false, version: '1.0.0' });
    expect(f).toHaveBeenCalledWith(URL, expect.objectContaining({ method: 'POST' }));
  });

  it.each([403, 404, 500])('turns %i into a German error without the URL', async (status) => {
    const err = await make(vi.fn().mockResolvedValue({ status }))
      .trigger()
      .catch((e: Error) => e);
    expect((err as Error).message).toMatch(/Portainer/);
    expect((err as Error).message).not.toContain('secret-token');
  });

  it('treats a dropped connection as restarting', async () => {
    const s = make(vi.fn().mockRejectedValue(new Error('socket hang up')));
    await expect(s.trigger()).resolves.toMatchObject({ accepted: true, restarting: true });
  });

  it('rejects a second trigger while locked, allows it afterwards', async () => {
    const s = make(vi.fn().mockResolvedValue({ status: 200 }));
    await s.trigger(1000);
    await expect(s.trigger(1010)).rejects.toThrow('läuft bereits');
    await expect(s.trigger(1000 + UPDATE_LOCK_MS)).resolves.toMatchObject({ accepted: true });
  });

  it('does not lock after a webhook error', async () => {
    const f = vi.fn().mockResolvedValueOnce({ status: 500 }).mockResolvedValueOnce({ status: 200 });
    const s = make(f);
    await expect(s.trigger(1)).rejects.toThrow();
    await expect(s.trigger(2)).resolves.toMatchObject({ accepted: true });
  });
});
