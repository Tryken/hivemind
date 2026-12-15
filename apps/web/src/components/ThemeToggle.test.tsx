import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeToggle } from './ThemeToggle';

describe('ThemeToggle', () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it('labels every option for assistive tech, also when only the icon shows', () => {
    render(<ThemeToggle />);
    for (const label of ['Dunkel', 'Hell', 'System']) {
      const option = screen.getByRole('radio', { name: label });
      expect(option.getAttribute('title')).toBe(label);
    }
  });

  it('starts on dark and marks it as checked', () => {
    render(<ThemeToggle />);
    expect(screen.getByRole('radio', { name: 'Dunkel' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Hell' }).getAttribute('aria-checked')).toBe('false');
  });

  it('switches the theme and remembers the choice', () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('radio', { name: 'Hell' }));
    expect(screen.getByRole('radio', { name: 'Hell' }).getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('ab-theme')).toBe('light');
  });
});
