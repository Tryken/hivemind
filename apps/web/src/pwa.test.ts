import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerServiceWorker } from './registerServiceWorker';

const pub = (f: string) => readFileSync(resolve(__dirname, '../public', f), 'utf8');

describe('manifest', () => {
  const manifest = JSON.parse(pub('manifest.webmanifest'));
  const tokens = JSON.parse(readFileSync(resolve(__dirname, '../../../design/drafts/ds/agentenboard/tokens.json'), 'utf8'));
  const bg = tokens.color.tokens.find((t: { name: string }) => t.name === 'bg').value.dark;

  it('has the required install fields', () => {
    expect(manifest.name).toBe('Hivemind');
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
  });

  it('takes its colours from the design tokens', () => {
    expect(manifest.background_color).toBe(bg);
    expect(manifest.theme_color).toBe(bg);
  });

  it('lists 192 and 512 png icons with purpose any', () => {
    for (const size of ['192x192', '512x512']) {
      const icon = manifest.icons.find((i: { sizes: string }) => i.sizes === size);
      expect(icon.type).toBe('image/png');
      expect(icon.purpose).toBe('any');
    }
  });
});

describe('share target (HIVE-126)', () => {
  const manifest = JSON.parse(pub('manifest.webmanifest'));
  const mod = { exports: {} as { shareQuery: (f: FormData, n: number) => string } };
  new Function('module', 'self', pub('sw.js'))(mod, { addEventListener: () => undefined });

  it('declares a POST share target for text and images', () => {
    const t = manifest.share_target;
    expect(t.action).toBe('/teilen');
    expect(t.method).toBe('POST');
    expect(t.enctype).toBe('multipart/form-data');
    expect(t.params).toMatchObject({ title: 'title', text: 'text', url: 'url' });
    expect(t.params.files[0].accept).toContain('image/*');
  });

  it('handler builds the form query from shared fields', () => {
    const f = new FormData();
    f.set('title', 'Fehler');
    f.set('text', '  ');
    f.set('url', 'https://x.test');
    expect(mod.exports.shareQuery(f, 2)).toBe('title=Fehler&url=https%3A%2F%2Fx.test&files=2');
    expect(mod.exports.shareQuery(new FormData(), 0)).toBe('');
  });
});

describe('service worker push payload', () => {
  const mod = { exports: {} as { parsePush: (d: unknown) => { title: string; body: string; url: string; tag: string } } };
  new Function('module', 'self', pub('sw.js'))(mod, { addEventListener: () => undefined });
  const data = (v: unknown) => ({ json: () => v });

  it('liest Titel, Text und Ticket-Adresse', () => {
    const m = mod.exports.parsePush(data({ title: 'Neue Rückfrage', body: 'x', url: '/p/HIVE/t/HIVE-1', tag: 'q' }));
    expect(m).toEqual({ title: 'Neue Rückfrage', body: 'x', url: '/p/HIVE/t/HIVE-1', tag: 'q' });
  });

  it('öffnet nur Pfade der eigenen App und fällt bei Fehlern zurück', () => {
    expect(mod.exports.parsePush(data({ url: 'https://evil.test' })).url).toBe('/');
    expect(mod.exports.parsePush(data({ url: '//evil.test' })).url).toBe('/');
    const bad = { json: () => { throw new Error('kaputt'); } };
    expect(mod.exports.parsePush(bad)).toEqual({ title: 'Hivemind', body: '', url: '/', tag: 'hivemind' });
    expect(mod.exports.parsePush(undefined).title).toBe('Hivemind');
  });
});

describe('service worker fetch filter', () => {
  const mod = { exports: {} as { isCacheable: (r: unknown, o: string) => boolean } };
  new Function('module', 'self', pub('sw.js'))(mod, { addEventListener: () => undefined });
  const origin = 'https://hive.test';
  const req = (path: string, method = 'GET', base = origin) => ({
    url: base + path,
    method,
    headers: new Headers(),
  });

  it('caches shell assets', () => {
    expect(mod.exports.isCacheable(req('/'), origin)).toBe(true);
    expect(mod.exports.isCacheable(req('/assets/app.js'), origin)).toBe(true);
  });

  it('never caches api, websocket, non-GET or cross-origin requests', () => {
    expect(mod.exports.isCacheable(req('/api/tickets'), origin)).toBe(false);
    expect(mod.exports.isCacheable(req('/ws/events'), origin)).toBe(false);
    expect(mod.exports.isCacheable(req('/x', 'POST'), origin)).toBe(false);
    expect(mod.exports.isCacheable(req('/x', 'GET', 'https://other.test'), origin)).toBe(false);
  });
});

describe('registerServiceWorker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('registers on load in production when supported', () => {
    const register = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    const add = vi.spyOn(window, 'addEventListener').mockImplementation((_t, cb) => (cb as () => void)());
    registerServiceWorker(true);
    expect(add).toHaveBeenCalledWith('load', expect.any(Function));
    expect(register).toHaveBeenCalledWith('/sw.js');
  });

  it('does nothing outside production or without support', () => {
    const register = vi.fn().mockResolvedValue(undefined);
    const add = vi.spyOn(window, 'addEventListener');
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    registerServiceWorker(false);
    vi.stubGlobal('navigator', {});
    registerServiceWorker(true);
    expect(add).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });
});
