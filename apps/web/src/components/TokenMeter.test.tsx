import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TokenMeter } from './TokenMeter';

describe('TokenMeter', () => {
  it('shows use against the budget', () => {
    render(<TokenMeter used={50_000} limit={200_000} />);
    expect(screen.getByText('50.000 / 200.000')).toBeTruthy();
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('25');
  });

  it('shows an empty state without a budget', () => {
    render(<TokenMeter used={1200} limit={null} />);
    expect(screen.getByText('Kein Budget gesetzt')).toBeTruthy();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('caps at 100 percent', () => {
    render(<TokenMeter used={500} limit={100} />);
    expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('100');
  });
});
