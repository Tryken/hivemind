import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoopBrakeSection } from './LoopBrake';
import { TagChip } from '../ui/components';

const resume = vi.fn();
vi.mock('../api/board', () => ({ useResumeTicket: () => ({ mutate: resume, isPending: false }) }));

beforeEach(() => resume.mockClear());

describe('LoopBrakeSection (HIVE-159)', () => {
  it('shows nothing for a ticket that is not held', () => {
    const { container } = render(<LoopBrakeSection ticket={{ key: 'HIVE-1', loopReason: null, loopSha: null, loopSince: null }} />);
    expect(container.firstChild).toBeNull();
  });

  it('shows reason and SHA and resumes with the button', () => {
    render(
      <LoopBrakeSection
        ticket={{ key: 'HIVE-1', loopReason: 'Gleiche Rückgabe ohne neuen Commit', loopSha: 'abcdef1234', loopSince: '2026-01-01T10:00:00Z' }}
      />,
    );
    expect(screen.getByText('Gleiche Rückgabe ohne neuen Commit')).toBeTruthy();
    expect(screen.getByText(/Stand abcdef1/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fortsetzen' }));
    expect(resume).toHaveBeenCalled();
  });

  it('renders the system tag in the error tone', () => {
    render(<TagChip tag="Angehalten: Schleife" system />);
    expect(screen.getByText('Angehalten: Schleife').closest('[data-system]')?.className).toContain('text-error');
  });
});
