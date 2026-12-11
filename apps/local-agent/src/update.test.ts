import { describe, expect, it } from 'vitest';
import { compareVersions, decideUpdate, isNewer, isReleasePending, updateLabel, updateMessage } from './update';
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
