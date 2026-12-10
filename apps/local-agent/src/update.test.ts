import { describe, expect, it } from 'vitest';
import { decideUpdate, isNewer, updateMessage } from './update';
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
