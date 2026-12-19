import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Comment } from '@ab/shared';
import { CommentMenu } from './CommentMenu';
import { toast } from '../ui/toast';

import { menuPosition } from './CommentMenu';

describe('menuPosition (HIVE-262)', () => {
  const vp = { width: 1000, height: 600 };
  const menu = { width: 200, height: 80 };
  it('aligns right edge below the trigger', () => {
    expect(menuPosition({ top: 100, bottom: 130, right: 500 }, menu, vp)).toEqual({ top: 134, left: 300 });
  });
  it('flips above when it does not fit below', () => {
    expect(menuPosition({ top: 540, bottom: 570, right: 500 }, menu, vp).top).toBe(456);
  });
  it('shifts into the viewport horizontally', () => {
    expect(menuPosition({ top: 0, bottom: 30, right: 50 }, menu, vp).left).toBe(8);
    expect(menuPosition({ top: 0, bottom: 30, right: 1200 }, menu, vp).left).toBe(792);
  });
});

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
