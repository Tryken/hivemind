import { describe, expect, it, vi } from 'vitest';
import { MachinesService } from './machines.service';

/** HIVE-249: connector sets machine settings (log to server, autostart) */
function setup(current = { logToServer: false, autostart: false }, revokedAt: Date | null = null) {
  const db = {
    select: () => ({ from: () => ({ where: async () => [{ id: 'm1', name: 'PC', revokedAt }] }) }),
  };
  const create = vi.fn(async (_kind: string, _text: string, _ticket: string | null) => undefined);
  const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never, { create } as never);
  const state = { ...current };
  const call = vi.fn(async (_id: string, method: string, params?: Partial<typeof state>) => {
    if (method === 'machine.info') {
      return { appVersion: '1', platform: 'win32', hostname: 'PC', settings: { serverUrl: 'x', machineName: 'PC', ...state } };
    }
    Object.assign(state, params);
    return { ...state };
  });
  svc.hub.call = call as never;
  return { svc, call, create };
}

describe('MachinesService.setSettings (HIVE-249)', () => {
  it('sets "Protokoll an den Server senden" and writes one history entry', async () => {
    const { svc, call, create } = setup();
    expect(await svc.setSettings('m1', { logToServer: true }, 'Connector')).toEqual({ logToServer: true, autostart: false });
    expect(call).toHaveBeenCalledWith('m1', 'machine.settings', { logToServer: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![1]).toMatch(/PC: Protokoll an den Server senden von aus auf an gestellt \(Connector/);
  });

  it('sets autostart and writes one history entry', async () => {
    const { svc, create } = setup();
    expect(await svc.setSettings('m1', { autostart: true }, 'Orchestrator')).toEqual({ logToServer: false, autostart: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![1]).toMatch(/Autostart von aus auf an/);
  });

  it('writes one entry per changed setting and none for unchanged values', async () => {
    const { svc, create } = setup({ logToServer: true, autostart: false });
    await svc.setSettings('m1', { logToServer: true, autostart: true }, 'Connector');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('only talks to the addressed machine', async () => {
    const { svc, call } = setup();
    await svc.setSettings('m1', { autostart: true }, 'Connector');
    expect(call.mock.calls.every((c) => c[0] === 'm1')).toBe(true);
  });

  it('notes "unbekannt" when the app did not report its old settings, and works without inbox', async () => {
    const { svc, call, create } = setup();
    call.mockImplementation((async (_id: string, method: string) =>
      method === 'machine.info'
        ? { appVersion: '1', platform: 'win32', hostname: 'PC' }
        : { logToServer: false, autostart: true }) as never);
    await svc.setSettings('m1', { autostart: true }, 'Connector');
    expect(create.mock.calls[0]![1]).toMatch(/von unbekannt auf an/);
    const bare = new MachinesService(
      { select: () => ({ from: () => ({ where: async () => [{ id: 'm1', name: 'PC', revokedAt: null }] }) }) } as never,
      { emit: vi.fn() } as never,
      { onChange: vi.fn() } as never,
    );
    bare.hub.call = call as never;
    await expect(bare.setSettings('m1', { autostart: true }, 'Connector')).resolves.toEqual({ logToServer: false, autostart: true });
  });

  it('notes "aus" for a switched-off setting', async () => {
    const { svc, create } = setup({ logToServer: false, autostart: true });
    await svc.setSettings('m1', { autostart: false }, 'Connector');
    expect(create.mock.calls[0]![1]).toMatch(/von an auf aus/);
  });

  it('rejects empty changes and revoked machines', async () => {
    await expect(setup().svc.setSettings('m1', {}, 'Connector')).rejects.toThrow();
    await expect(setup(undefined, new Date()).svc.setSettings('m1', { autostart: true }, 'Connector')).rejects.toThrow(/nicht gefunden/);
  });
});
