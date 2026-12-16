import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const css = readFileSync(resolve(root, 'src/index.css'), 'utf8');

describe('mobile base layout', () => {
  it('locks zoom and covers the safe area', () => {
    expect(html).toContain('maximum-scale=1');
    expect(html).toContain('viewport-fit=cover');
  });

  it('sets theme-color for light and dark and the iOS status bar', () => {
    expect(html).toMatch(/theme-color[^>]*prefers-color-scheme: dark/);
    expect(html).toMatch(/theme-color[^>]*prefers-color-scheme: light/);
    expect(html).toContain('apple-mobile-web-app-status-bar-style');
  });

  it('prevents iOS pinch via gesturestart', () => {
    expect(html).toMatch(/addEventListener\('gesturestart'/);
  });

  it('defines layout tokens, no body scroll, touch-action and 16px inputs', () => {
    for (const t of ['--safe-top', '--safe-bottom', '--nav-height', '--input-font-size: 1rem'])
      expect(css).toContain(t);
    expect(css).toContain('overscroll-behavior: none');
    expect(css).toContain('touch-action: manipulation');
    expect(css).toContain('font-size: var(--input-font-size)');
  });
});
