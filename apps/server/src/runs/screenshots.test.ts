import { describe, expect, it, vi } from 'vitest';
import { RunStartSchema } from '@ab/shared';
import { promptInput, boardToolsFor, disallowedToolsFor } from '@ab/shared/runner';
import {
  MAX_IMAGE_EDGE,
  affectedPages,
  missingScreenshotsNote,
  screenshotsFor,
  systemPrompt,
} from './context';
import { encodePng, pngSize, resizePng } from './png';
import { ReferenceScreenshotsService } from './reference-screenshots.service';

/** fixture: 3200 × 1000 RGBA with a gradient */
const fixture = () => {
  const w = 3200;
  const h = 1000;
  const pixels = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) pixels.set([i % 256, (i >> 4) % 256, 90, 255], i * 4);
  return encodePng({ width: w, height: h, channels: 4, pixels });
};

describe('HIVE-256 resizePng', () => {
  it('scales the long edge to 1568 px, keeps the ratio, output is a valid PNG', () => {
    const out = resizePng(fixture(), MAX_IMAGE_EDGE);
    expect(pngSize(out)).toEqual({ width: 1568, height: 490 });
  });
  it('leaves small images untouched and rejects non-PNG', () => {
    const small = encodePng({ width: 2, height: 2, channels: 3, pixels: Buffer.alloc(12, 7) });
    expect(resizePng(small, MAX_IMAGE_EDGE)).toBe(small);
    expect(() => resizePng(Buffer.from('nope'), 10)).toThrow();
  });
});

describe('HIVE-256 affected pages', () => {
  it('reads names after the field, backticked, plain or as a list', () => {
    expect(affectedPages('Ziel\n- Feldname: „Betroffene Seiten“: `board`, `board-handy`')).toEqual(['board', 'board-handy']);
    expect(affectedPages('Betroffene Seiten: board, ticket-detail.png')).toEqual(['board', 'ticket-detail']);
    expect(affectedPages('## Betroffene Seiten\n- board\n- backlog\n\nText')).toEqual(['board', 'backlog']);
    expect(affectedPages('nichts')).toEqual([]);
    expect(affectedPages('Betroffene Seiten: ../../etc/passwd')).toEqual([]);
  });
  it('designer gets at most 4 names, every other role none', () => {
    const d = 'Betroffene Seiten: a, b, c, d, e, f';
    expect(screenshotsFor('designer', d)).toEqual(['a', 'b', 'c', 'd']);
    for (const r of ['consultant', 'developer', 'reviewer', 'orchestrator'] as const) expect(screenshotsFor(r, d)).toEqual([]);
  });
  it('consultant prompt names the field', () => {
    expect(systemPrompt('consultant', '')).toContain('Betroffene Seiten');
  });
  it('missing note names the pages', () => {
    expect(missingScreenshotsNote(['board'])).toContain('„board“');
  });
});

describe('HIVE-256 role tools and first message', () => {
  it('get_screenshot only for the designer', () => {
    expect(boardToolsFor('designer')).toContain('get_screenshot');
    for (const r of ['consultant', 'developer', 'reviewer']) {
      expect(boardToolsFor(r)).not.toContain('get_screenshot');
      expect(disallowedToolsFor(r, false)).toContain('mcp__board__get_screenshot');
    }
    expect(disallowedToolsFor('designer', false)).not.toContain('mcp__board__get_screenshot');
  });
  it('promptInput stays text without images and streams one message with images', async () => {
    expect(promptInput('hi', undefined)).toBe('hi');
    const img = { name: 'board', mediaType: 'image/png' as const, data: 'AAAA' };
    const it = promptInput('hi', [img]) as unknown as AsyncIterable<{ message: { content: { type: string }[] } }>;
    const got: { message: { content: { type: string }[] } }[] = [];
    for await (const m of it) got.push(m);
    expect(got).toHaveLength(1);
    expect(got[0]!.message.content.map((c) => c.type)).toEqual(['text', 'image', 'text']);
  });
  it('RunStart accepts at most 4 images', () => {
    const img = { name: 'a', mediaType: 'image/png', data: 'AA' };
    expect(RunStartSchema.shape.images.safeParse([img, img, img, img, img]).success).toBe(false);
    expect(RunStartSchema.shape.images.safeParse([img]).success).toBe(true);
  });
});

describe('HIVE-256 ReferenceScreenshotsService', () => {
  const png = fixture();
  const ci = () => ({
    read: vi.fn(async (_p: string, path: string) => {
      if (path.startsWith('/contents/')) return [{ name: 'board.png', sha: 's1' }, { name: 'bad.png', sha: 's2' }];
      if (path.endsWith('/s1')) return { encoding: 'base64', content: png.toString('base64') };
      return { encoding: 'base64', content: Buffer.from('kein png').toString('base64') };
    }),
  });

  it('delivers scaled images and reports missing and unreadable ones', async () => {
    const svc = new ReferenceScreenshotsService(ci() as never);
    const r = await svc.forNames('p', 'dev', ['board', 'fehlt', 'bad']);
    expect(r.missing).toEqual(['fehlt', 'bad']);
    expect(r.images).toHaveLength(1);
    expect(pngSize(Buffer.from(r.images[0]!.data, 'base64')).width).toBe(1568);
  });
  it('without a reachable branch every name is missing', async () => {
    const svc = new ReferenceScreenshotsService({ read: vi.fn().mockRejectedValue(new Error('x')) } as never);
    expect(await svc.forNames('p', 'dev', ['board'])).toEqual({ images: [], missing: ['board'] });
    expect((await svc.forNames('p', 'dev', [])).images).toEqual([]);
  });
  it('rejects the 5th reload of a run, other runs are not affected', async () => {
    const svc = new ReferenceScreenshotsService(ci() as never);
    for (let i = 0; i < 4; i++) await svc.reload('run1', 'p', 'dev', 'board');
    await expect(svc.reload('run1', 'p', 'dev', 'board')).rejects.toThrow(/Limit/);
    await expect(svc.reload('run2', 'p', 'dev', 'board')).resolves.toMatchObject({ name: 'board' });
    await expect(svc.reload('run2', 'p', 'dev', 'fehlt')).rejects.toThrow(/keine Referenz/);
    svc.release('run1');
    await expect(svc.reload('run1', 'p', 'dev', 'board')).resolves.toBeDefined();
  });
});
