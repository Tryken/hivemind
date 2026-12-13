import { describe, expect, it, vi } from 'vitest';
import { cosine, HashEmbedder, NeuralEmbedder, transformersLoader } from './embedder';

describe('HashEmbedder', () => {
  it('is deterministic, 384-dim and normalised', () => {
    const e = new HashEmbedder();
    const v = e.embed('Hallo Welt');
    expect(v).toHaveLength(384);
    expect(e.embed('Hallo Welt')).toEqual(v);
    expect(cosine(v, v)).toBeCloseTo(1);
    expect(e.embed('').every((x) => x === 0)).toBe(true);
  });
});

describe('NeuralEmbedder', () => {
  it('uses the model with the e5 prefix', async () => {
    const extractor = vi.fn().mockResolvedValue({ data: new Float32Array([0.5, 0.25]) });
    const e = new NeuralEmbedder(() => Promise.resolve(extractor), vi.fn());
    expect(await e.embed('abc', 'query')).toEqual([0.5, 0.25]);
    await e.embed('abc');
    expect(extractor).toHaveBeenNthCalledWith(1, 'query: abc', { pooling: 'mean', normalize: true });
    expect(extractor).toHaveBeenNthCalledWith(2, 'passage: abc', { pooling: 'mean', normalize: true });
    expect(await e.isNeural()).toBe(true);
  });

  it('falls back to hash vectors with one warning when loading fails', async () => {
    const warn = vi.fn();
    const e = new NeuralEmbedder(() => Promise.reject(new Error('kaputt')), warn);
    const v = await e.embed('text');
    expect(v).toEqual(new HashEmbedder().embed('text'));
    await e.embed('more');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('kaputt');
    expect(await e.isNeural()).toBe(false);
  });

  it('falls back with a warning when loading hangs', async () => {
    const warn = vi.fn();
    const e = new NeuralEmbedder(() => new Promise(() => undefined), warn, 20);
    expect(await e.embed('t')).toEqual(new HashEmbedder().embed('t'));
    expect(warn.mock.calls[0]![0]).toContain('Fallback');
  });

  it('stringifies non-Error load failures', async () => {
    const warn = vi.fn();
    await new NeuralEmbedder(() => Promise.reject('x'), warn).embed('t');
    expect(warn.mock.calls[0]![0]).toContain('x');
  });
});

describe('transformersLoader', () => {
  it('rejects (and so triggers the fallback) when the package or model is unavailable', async () => {
    await expect(transformersLoader('/nonexistent-model-dir')()).rejects.toBeDefined();
  });
});
