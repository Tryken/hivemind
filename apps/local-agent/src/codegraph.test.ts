import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codegraphConfig, resolveCodegraph } from './codegraph';

describe('codegraphConfig', () => {
  it('defaults to the codegraph binary (.cmd on Windows)', () => {
    expect(codegraphConfig({}, 'linux')).toEqual({ command: 'codegraph', args: ['serve', '--mcp'] });
    expect(codegraphConfig({}, 'win32').command).toBe('codegraph.cmd');
  });
  it('can be overridden centrally via env', () => {
    expect(codegraphConfig({ CODEGRAPH_COMMAND: '/x/cg', CODEGRAPH_ARGS: 'mcp  --foo' })).toEqual({
      command: '/x/cg',
      args: ['mcp', '--foo'],
    });
  });
});

describe('resolveCodegraph', () => {
  const env = { PATH: ['/a', '/b'].join(process.platform === 'win32' ? ';' : ':') };
  const base = { env, platform: 'linux' as const };

  it('returns a stdio server rooted at cwd when binary and index exist', async () => {
    const r = await resolveCodegraph('/p', {
      ...base,
      exists: async (f) => f === join('/b', 'codegraph') || f === join('/p', '.codegraph'),
    });
    expect(r).toEqual({
      ok: true,
      server: { type: 'stdio', command: 'codegraph', args: ['serve', '--mcp'], cwd: '/p' },
    });
  });

  it('warns when the binary is missing', async () => {
    const r = await resolveCodegraph('/p', { ...base, exists: async () => false });
    expect(r).toMatchObject({ ok: false, warning: expect.stringContaining('codegraph init') });
  });

  it('warns when the project is not initialised', async () => {
    const r = await resolveCodegraph('/p', { ...base, exists: async (f) => f === join('/b', 'codegraph') });
    expect(r).toMatchObject({ ok: false, warning: expect.stringContaining('nicht initialisiert') });
  });

  it('checks an explicit command path directly', async () => {
    const r = await resolveCodegraph('/p', {
      env: { CODEGRAPH_COMMAND: '/opt/cg' },
      exists: async () => true,
    });
    expect(r).toMatchObject({ ok: true });
  });

  it('works with the real filesystem lookup', async () => {
    const r = await resolveCodegraph('/definitely/not/here', { env: { PATH: '' } });
    expect(r.ok).toBe(false);
  });
});
