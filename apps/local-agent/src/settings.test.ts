import { describe, expect, it } from 'vitest';
import { defaultSettings, parseStored, tunnelUrl, validateSettings } from './settings';

const valid = {
  serverUrl: 'https://hm.example.de/',
  machineName: 'Spielerechner',
  autostart: true,
};

describe('settings', () => {
  it('accepts valid input and trims the trailing slash', () => {
    const r = validateSettings(valid);
    expect(r).toEqual({ ok: true, settings: { ...valid, serverUrl: 'https://hm.example.de', autoUpdate: false, logToServer: false, notifyQuestions: true, notifyDisconnect: true } });
  });

  it('keeps the log-to-server option, default off', () => {
    expect(defaultSettings('pc').logToServer).toBe(false);
    expect(parseStored('{"logToServer":true}', 'pc').logToServer).toBe(true);
    const r = validateSettings({ ...valid, logToServer: true });
    expect(r.ok && r.settings.logToServer).toBe(true);
  });

  it('allows plain http only for localhost', () => {
    expect(validateSettings({ ...valid, serverUrl: 'http://localhost:3000' }).ok).toBe(true);
    const r = validateSettings({ ...valid, serverUrl: 'http://hm.example.de' });
    expect(r).toEqual({ ok: false, errors: { serverUrl: 'Nur https, außer für localhost' } });
  });

  it('returns one German message per field', () => {
    const r = validateSettings({ ...valid, serverUrl: 'nope', machineName: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.serverUrl).toMatch(/vollständige Adresse/);
      expect(r.errors.machineName).toBeDefined();
    }
    expect(validateSettings(null)).toEqual({ ok: false, errors: { form: expect.any(String) } });
  });

  it('derives the tunnel address', () => {
    expect(tunnelUrl('https://hm.example.de')).toBe('wss://hm.example.de/api/machines/ws');
    expect(tunnelUrl('http://localhost:3000')).toBe('ws://localhost:3000/api/machines/ws');
  });

  it('loads stored settings over defaults and survives broken files', () => {
    expect(parseStored(null, 'pc')).toEqual(defaultSettings('pc'));
    expect(parseStored('{oops', 'pc')).toEqual(defaultSettings('pc'));
    expect(parseStored('{"autostart":"yes"}', 'pc')).toEqual(defaultSettings('pc'));
    expect(defaultSettings('pc').autoUpdate).toBe(false);
    expect(parseStored('{"autoUpdate":true}', 'pc').autoUpdate).toBe(true);
    expect(parseStored('{"machineName":"Laptop","autostart":false}', 'pc')).toMatchObject({
      machineName: 'Laptop',
      autostart: false,
    });
  });
});
