import { describe, expect, it, vi } from 'vitest';
import { applyTheme, readStoredMode, resolveTheme } from './theme';

describe('theme', () => {
  it('resolves system mode from the OS preference', () => {
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
  });

  it('reads a stored mode and defaults to dark', () => {
    expect(readStoredMode({ getItem: () => 'light' })).toBe('light');
    expect(readStoredMode({ getItem: () => 'bogus' })).toBe('dark');
    expect(readStoredMode(undefined)).toBe('dark');
    expect(
      readStoredMode({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe('dark');
  });

  it('applies the theme to the root element and stores it', () => {
    vi.useFakeTimers();
    const root = document.createElement('html');
    applyTheme('light', root);
    expect(root.dataset.theme).toBe('light');
    expect(root.style.colorScheme).toBe('light');
    expect(root.classList.contains('ab-theme-switching')).toBe(true);
    vi.advanceTimersByTime(400);
    expect(root.classList.contains('ab-theme-switching')).toBe(false);
    expect(localStorage.getItem('ab-theme')).toBe('light');
    vi.useRealTimers();
  });

  it('survives unavailable storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => applyTheme('dark', document.createElement('html'))).not.toThrow();
    spy.mockRestore();
  });
});
