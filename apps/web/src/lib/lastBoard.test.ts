import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLastBoard, getLastBoard, setLastBoard } from './lastBoard';

describe('lastBoard', () => {
  beforeEach(() => localStorage.clear());

  it('speichert und liest den Projektschlüssel', () => {
    expect(getLastBoard()).toBeNull();
    setLastBoard('HIVE');
    expect(getLastBoard()).toBe('HIVE');
  });

  it('ignoriert ungültige Einträge', () => {
    localStorage.setItem('ab.lastBoard', '../evil path');
    expect(getLastBoard()).toBeNull();
  });

  it('löscht nur den passenden Eintrag, ohne Argument immer', () => {
    setLastBoard('HIVE');
    clearLastBoard('OTHER');
    expect(getLastBoard()).toBe('HIVE');
    clearLastBoard('HIVE');
    expect(getLastBoard()).toBeNull();
    setLastBoard('A');
    clearLastBoard();
    expect(getLastBoard()).toBeNull();
  });

  it('übersteht fehlenden Speicher', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('x');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('x');
    });
    const rm = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('x');
    });
    expect(getLastBoard()).toBeNull();
    expect(() => setLastBoard('A')).not.toThrow();
    expect(() => clearLastBoard()).not.toThrow();
    spy.mockRestore();
    set.mockRestore();
    rm.mockRestore();
  });
});
