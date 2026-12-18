import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  decideUpdate,
  forceUpdate,
  isNewer,
  isReleasePending,
  updateInterval,
  updateLabel,
  updateMessage,
} from './update';
import { statusLabel } from './status';

describe('update decision', () => {
  it('compares versions', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('v1.0.0', '1.0.0')).toBe(false);
    expect(isNewer('1.0.0', '1.0.1')).toBe(false);
    expect(isNewer('1.0.0-beta.1', '0.9.0')).toBe(true);
  });

  it('asks only for newer, not skipped versions and waits for running agents', () => {
    expect(decideUpdate('0.1.0', { version: '0.2.0' }, 0)).toBe('prompt');
    expect(decideUpdate('0.1.0', { version: '0.2.0' }, 2)).toBe('wait-for-agents');
    expect(decideUpdate('0.2.0', { version: '0.2.0' }, 0)).toBe('ignore');
    expect(decideUpdate('0.1.0', { version: '0.2.0' }, 0, '0.2.0')).toBe('ignore');
  });

  it('auto-update installs without asking, but only when no agent runs (HIVE-49)', () => {
    expect(decideUpdate('0.1.0-dev.1', { version: '0.1.0-dev.2' }, 0, undefined, true)).toBe('install');
    expect(decideUpdate('0.1.0-dev.1', { version: '0.1.0-dev.2' }, 1, undefined, true)).toBe('wait-for-agents');
    expect(decideUpdate('0.1.0-dev.2', { version: '0.1.0-dev.2' }, 0, undefined, true)).toBe('ignore');
    expect(updateInterval(true)).toBe(5 * 60 * 1000);
    expect(updateInterval(false)).toBe(6 * 60 * 60 * 1000);
  });

  it('builds a plain dialog text from release notes', () => {
    expect(updateMessage({ version: '0.2.0', releaseNotes: '<p>Neu: Login</p>\n\n\n\nFix' })).toEqual({
      title: 'Hivemind 0.2.0 ist verfügbar',
      detail: 'Neu: Login\n\nFix',
    });
    expect(updateMessage({ version: '0.2.0', releaseNotes: [{ note: 'A' }, { note: null }] }).detail).toBe('A');
    expect(updateMessage({ version: '0.2.0' }).detail).toMatch(/Verbesserungen/);
  });
});

describe('pre-releases and update area', () => {
  it('orders pre-releases like semver', () => {
    expect(isNewer('0.1.0-dev.2', '0.1.0-dev.1')).toBe(true);
    expect(isNewer('0.1.0-dev.10', '0.1.0-dev.9')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0-dev.9')).toBe(true);
    expect(isNewer('0.1.0-dev.9', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0-dev.1', '0.1.0-dev.1')).toBe(false);
    expect(compareVersions('1.0.0-dev.1.1', '1.0.0-dev.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-dev.1', '1.0.0-dev.1.1')).toBeLessThan(0);
    expect(compareVersions('1.0.0-beta', '1.0.0-alpha')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0);
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-1')).toBeGreaterThan(0);
    expect(compareVersions('2', '1.9.9')).toBeGreaterThan(0);
  });

  it('labels every update phase', () => {
    expect(updateLabel({ phase: 'idle' })).toBe('');
    expect(updateLabel({ phase: 'checking' })).toMatch(/Suche/);
    expect(updateLabel({ phase: 'none' })).toMatch(/neueste/);
    expect(updateLabel({ phase: 'downloading', version: '0.2.0', percent: 41.6 })).toBe(
      'Version 0.2.0 wird geladen … 42 %',
    );
    expect(updateLabel({ phase: 'ready', version: '0.2.0' })).toBe('Version 0.2.0 ist bereit.');
    expect(updateLabel({ phase: 'error', message: '404' })).toBe('Update fehlgeschlagen: 404');
    expect(updateLabel({ phase: 'dev' })).toMatch(/installierten/);
    expect(updateLabel({ phase: 'pending' })).toBe('Update wird noch gebaut.');
  });
});

describe('status labels', () => {
  it('describes every connection state in German', () => {
    expect(statusLabel('unconfigured')).toBe('Nicht eingerichtet');
    expect(statusLabel('connecting')).toBe('Verbinde …');
    expect(statusLabel('online')).toBe('Verbunden');
    expect(statusLabel('online', 1)).toBe('Verbunden · 1 Agent aktiv');
    expect(statusLabel('online', 3)).toBe('Verbunden · 3 Agenten aktiv');
    expect(statusLabel('offline')).toBe('Server nicht erreichbar');
    expect(statusLabel('unauthorized')).toBe('Token im Server noch nicht eingetragen');
  });
});

describe('isReleasePending', () => {
  it('detects 404 on latest.yml or an asset', () => {
    expect(isReleasePending('Cannot find latest.yml (https://x/latest.yml): HttpError: 404')).toBe(true);
    expect(isReleasePending('HttpError: 404 Not Found https://github.com/o/r/releases/download/v1/App.exe')).toBe(true);
  });
  it('keeps other errors as errors', () => {
    expect(isReleasePending('net::ERR_INTERNET_DISCONNECTED')).toBe(false);
    expect(isReleasePending('HttpError: 500 Server Error latest.yml')).toBe(false);
    expect(isReleasePending('Unexpected error 4041')).toBe(false);
  });
});

describe('forced update (HIVE-49)', () => {
  const base = { packaged: true, autoUpdate: true, requireAutoUpdate: true, runningAgents: 0, current: '0.1.0-dev.16' };
  it('refuses in dev builds, without auto-update and while agents run', async () => {
    const check = vi.fn();
    expect(await forceUpdate({ ...base, packaged: false, check, install: vi.fn() })).toEqual({ result: 'dev' });
    expect(await forceUpdate({ ...base, autoUpdate: false, check, install: vi.fn() })).toEqual({ result: 'disabled' });
    // a person in the server UI may update without the switch
    expect(await forceUpdate({ ...base, autoUpdate: false, requireAutoUpdate: false, check: async () => null, install: vi.fn() })).toMatchObject({ result: 'current' });
    expect(await forceUpdate({ ...base, runningAgents: 1, check, install: vi.fn() })).toEqual({ result: 'busy', activeTickets: [] });
    expect(await forceUpdate({ ...base, runningAgents: 2, activeTickets: ['HIVE-1', 'HIVE-2'], check, install: vi.fn() })).toEqual({
      result: 'busy',
      activeTickets: ['HIVE-1', 'HIVE-2'],
    });
    expect(check).not.toHaveBeenCalled();
  });
  it('reports current, or downloads and installs silently', async () => {
    const install = vi.fn();
    expect(await forceUpdate({ ...base, check: async () => null, install })).toEqual({ result: 'current', version: base.current });
    expect(await forceUpdate({ ...base, check: async () => ({ version: base.current }), install })).toMatchObject({ result: 'current' });
    expect(install).not.toHaveBeenCalled();
    const r = await forceUpdate({ ...base, check: async () => ({ version: '0.1.0-dev.17', download: Promise.resolve() }), install });
    expect(r).toEqual({ result: 'installing', version: '0.1.0-dev.17' });
    expect(install).toHaveBeenCalledOnce();
  });
  it('HIVE-218: 404 on latest.yml is "building", other errors still throw', async () => {
    const install = vi.fn();
    const r = await forceUpdate({
      ...base,
      check: async () => {
        throw new Error('Cannot find latest.yml (https://x/latest.yml): HttpError: 404');
      },
      install,
    });
    expect(r).toEqual({ result: 'building' });
    expect(install).not.toHaveBeenCalled();
    await expect(
      forceUpdate({ ...base, check: () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')), install }),
    ).rejects.toThrow('ERR_INTERNET');
    await expect(forceUpdate({ ...base, check: () => Promise.reject('boom'), install })).rejects.toBe('boom');
  });
});
