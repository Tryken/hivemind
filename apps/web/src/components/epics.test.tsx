import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { epicNameError } from '../api/epics';
import { EpicForm } from '../pages/EpicsPage';

const epics = [
  { id: 'a', name: 'Login' },
  { id: 'b', name: 'Export' },
];

describe('epicNameError', () => {
  it('accepts a new name', () => expect(epicNameError('Suche', epics)).toBeNull());
  it('rejects empty names', () => expect(epicNameError('   ', epics)).toMatch(/Epic-Namen/));
  it('rejects too long names', () => expect(epicNameError('x'.repeat(81), epics)).toMatch(/80/));
  it('rejects duplicates ignoring case', () => expect(epicNameError(' login ', epics)).toMatch(/schon/));
  it('allows keeping the own name when renaming', () => expect(epicNameError('Login', epics, 'a')).toBeNull());
});

describe('EpicForm', () => {
  it('blocks saving a duplicate and shows the hint', () => {
    const onSubmit = vi.fn();
    render(<EpicForm epics={epics} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Epic-Name'), { target: { value: 'export' } });
    expect(screen.getByRole('alert').textContent).toMatch(/schon/);
    expect((screen.getByRole('button', { name: 'Epic anlegen' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole('form'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits the trimmed name', () => {
    const onSubmit = vi.fn();
    render(<EpicForm epics={epics} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText('Epic-Name'), { target: { value: '  Suche ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Epic anlegen' }));
    expect(onSubmit).toHaveBeenCalledWith('Suche');
  });

  it('rename: save is disabled until the name changes', () => {
    const epic = { id: 'a', projectId: 'p', name: 'Login', createdAt: '', progress: { doneTickets: 0, totalTickets: 0, donePoints: 0, totalPoints: 0 } };
    render(<EpicForm epics={epics} epic={epic} onSubmit={() => {}} />);
    const save = () => screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Epic-Name'), { target: { value: 'Anmeldung' } });
    expect(save().disabled).toBe(false);
  });
});
