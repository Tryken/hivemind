import { describe, expect, it } from 'vitest';
import { applyAutostart, withActualAutostart, type LoginItems } from './autostart';
import { defaultSettings } from './settings';

/** registry mock: one boolean for HKCU Run entry */
function fakeRegistry(initial = false) {
  const reg = { entry: initial };
  const items: LoginItems = {
    getLoginItemSettings: () => ({ openAtLogin: reg.entry }),
    setLoginItemSettings: (s) => {
      reg.entry = s.openAtLogin;
    },
  };
  return { reg, items };
}

describe('autostart', () => {
  it('creates and removes the entry', () => {
    const { reg, items } = fakeRegistry();
    applyAutostart(items, true, true);
    expect(reg.entry).toBe(true);
    applyAutostart(items, false, true);
    expect(reg.entry).toBe(false);
  });

  it('leaves the registry alone in development', () => {
    const { reg, items } = fakeRegistry();
    applyAutostart(items, true, false);
    expect(reg.entry).toBe(false);
  });

  it('mirrors the actual state when opened', () => {
    const s = { ...defaultSettings('pc'), autostart: true };
    expect(withActualAutostart(s, fakeRegistry(false).items, true).autostart).toBe(false);
    expect(withActualAutostart({ ...s, autostart: false }, fakeRegistry(true).items, true).autostart).toBe(true);
    expect(withActualAutostart(s, fakeRegistry(false).items, false).autostart).toBe(true);
  });

  it('keeps the stored value when the registry cannot be read', () => {
    const s = defaultSettings('pc');
    const broken: LoginItems = {
      getLoginItemSettings: () => {
        throw new Error('x');
      },
      setLoginItemSettings: () => undefined,
    };
    expect(withActualAutostart(s, broken, true)).toEqual(s);
  });
});
