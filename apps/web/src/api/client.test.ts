import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './client';

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('sends json and parses json', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: 1 })));
    vi.stubGlobal('fetch', f);
    expect(await api('/x', { method: 'POST', body: { a: 1 } })).toEqual({ ok: 1 });
    expect(f).toHaveBeenCalledWith('/api/x', expect.objectContaining({ method: 'POST', body: '{"a":1}' }));
  });

  it('returns undefined for 204 and empty bodies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    expect(await api('/x')).toBeUndefined();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 200 })),
    );
    expect(await api('/x')).toBeUndefined();
  });

  it('turns server messages into ApiErrors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: ['a', 'b'] }), { status: 400 })),
    );
    await expect(api('/x')).rejects.toMatchObject({ status: 400, message: 'a, b' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'kaputt' }), { status: 409 })),
    );
    await expect(api('/x')).rejects.toMatchObject({ message: 'kaputt' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ nope: 1 }), { status: 500 })),
    );
    const err = (await api('/x').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('Fehler 500');
  });
});
