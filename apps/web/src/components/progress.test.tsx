import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RunProgress } from '../ui/components';

describe('RunProgress (HIVE-51)', () => {
  it('shows percent and sentence, nothing without a report', () => {
    const live = { percent: 40, doing: 'Tests schreiben', next: 'Doku', at: new Date().toISOString() };
    const { container, rerender } = render(<RunProgress live={null} />);
    expect(container.innerHTML).toBe('');
    rerender(<RunProgress live={live} />);
    expect(screen.getByText('ca. 40 %')).toBeTruthy();
    expect(screen.getByText('Tests schreiben')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
  });
});
