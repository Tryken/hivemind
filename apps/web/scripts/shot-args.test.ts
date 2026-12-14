import { describe, expect, it } from 'vitest';
import { parseShotArgs } from './shot-args';

describe('parseShotArgs', () => {
  it('defaults to desktop without state', () => {
    expect(parseShotArgs(['board'])).toEqual({
      ok: true,
      args: { page: 'board', viewport: 'desktop', state: undefined, name: 'board' },
    });
  });

  it('reads viewport and state into the file name', () => {
    const r = parseShotArgs(['board', '--viewport', 'handy', '--zustand', 'leer']);
    expect(r).toMatchObject({ ok: true, args: { viewport: 'handy', state: 'leer', name: 'board-handy-leer' } });
  });

  it('lists valid pages for an unknown or missing page', () => {
    expect(parseShotArgs(['nix'])).toMatchObject({ ok: false, error: expect.stringContaining('Gültige Seiten: login') });
    expect(parseShotArgs([])).toMatchObject({ ok: false, error: expect.stringContaining('(keine)') });
  });

  it('rejects unknown viewport, state and option with the valid values', () => {
    expect(parseShotArgs(['board', '--viewport', 'tv'])).toMatchObject({ ok: false, error: expect.stringContaining('handy, desktop') });
    expect(parseShotArgs(['board', '--zustand', 'x'])).toMatchObject({ ok: false, error: expect.stringContaining('leer, fehler, laden') });
    expect(parseShotArgs(['board', '--foo'])).toMatchObject({ ok: false, error: expect.stringContaining('Unbekannte Option --foo') });
  });

  it('rejects a missing option value and a second page', () => {
    expect(parseShotArgs(['board', '--viewport'])).toMatchObject({ ok: false });
    expect(parseShotArgs(['board', '--zustand', '--viewport'])).toMatchObject({ ok: false });
    expect(parseShotArgs(['board', 'login'])).toMatchObject({ ok: false });
  });
});
