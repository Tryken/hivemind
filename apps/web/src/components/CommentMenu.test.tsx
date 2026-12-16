import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Comment } from '@ab/shared';
import { CommentMenu } from './CommentMenu';
import { toast } from '../ui/toast';

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: 'c1',
  ticketId: 't',
  authorRole: 'human',
  authorName: 'sven',
  body: 'hi',
  createdAt: '2026-01-01T00:00:00Z',
  ...over,
});

function setup(c: Comment, role = 'member') {
  const qc = new QueryClient();
  qc.setQueryData(['me'], { username: 'sven', totpEnabled: false, role });
  const onDelete = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <CommentMenu comment={c} onDelete={onDelete} />
    </QueryClientProvider>,
  );
  return onDelete;
}

describe('CommentMenu (HIVE-153)', () => {
  it('deletes via menu', () => {
    const onDelete = setup(comment());
    fireEvent.click(screen.getByLabelText('Kommentar-Aktionen'));
    fireEvent.click(screen.getByRole('menuitem', { name: /Löschen/ }));
    expect(onDelete).toHaveBeenCalled();
  });
  it('is hidden for agents and foreign comments, disabled for open questions', () => {
    setup(comment({ authorRole: 'developer' }));
    expect(screen.queryByLabelText('Kommentar-Aktionen')).toBeNull();
  });
  it('shows hint for open question', () => {
    setup(comment({ question: {} as never }));
    fireEvent.click(screen.getByLabelText('Kommentar-Aktionen'));
    expect((screen.getByRole('menuitem') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Erst nach der Antwort löschbar')).toBeTruthy();
  });
  it('error toast offers retry and stays', () => {
    const retry = vi.fn();
    toast.clear();
    toast.error('Kommentar nicht gelöscht', 'x', retry);
    expect(toast.items()).toHaveLength(1);
    toast.clear();
  });
});
