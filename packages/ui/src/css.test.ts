import { describe, expect, it } from 'vitest';
import { toCss } from './css';
import { tokens, valueFor, cssVar, THEMES } from './tokens';
import { preset } from './tailwind-preset';

describe('tokens → css', () => {
  const css = toCss(tokens);

  it('puts the first theme on :root and the rest on data-theme', () => {
    expect(THEMES[0]).toBe('dark');
    expect(css).toContain(':root, [data-theme="dark"] {');
    expect(css).toContain('[data-theme="light"] {');
    expect(css).toContain('--accent: #ff8a5c;');
    expect(css).toContain('--accent: #e4572e;');
  });

  it('emits spacing, fonts and type styles', () => {
    expect(css).toContain('--space-4: 16px;');
    expect(css).toContain('--font-sans:');
    expect(css).toMatch(/\.title \{ font-family: var\(--font-sans\); font-size: 20px;/);
  });

  it('falls back to the first theme for missing values', () => {
    expect(valueFor({ name: 'x', value: { dark: '#000' } }, 'light', 'dark')).toBe('#000');
    expect(valueFor({ name: 'x', value: '#fff' }, 'light', 'dark')).toBe('#fff');
    expect(valueFor({ name: 'x', value: {} }, 'light', 'dark')).toBe('');
  });

  it('refuses token files without themes', () => {
    expect(() => toCss({ ...tokens, color: { themes: [], tokens: [] } })).toThrow();
  });
});

describe('tailwind preset', () => {
  it('maps utilities to css variables', () => {
    expect(cssVar('ink')).toBe('var(--ink)');
    expect(preset.theme.colors.accent).toBe('var(--accent)');
    expect(tokens.spacing.tokens.map((t) => t.value)).toEqual(['4px', '8px', '12px', '16px', '20px', '24px', '32px']);
    expect(preset.theme.borderRadius.lg).toBe('var(--radius-lg)');
    expect(preset.theme.extend.transitionDuration.base).toBe('var(--duration-base)');
  });
});
