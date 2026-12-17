import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Attachment } from '@ab/shared';
import { CommentShots, jumpToAttachments } from './TicketPanel';

const ID1 = '11111111-1111-1111-1111-111111111111';
const ID2 = '22222222-2222-2222-2222-222222222222';
const att = (id: string, over: Partial<Attachment> = {}): Attachment => ({
  id,
  ticketId: 't',
  fileName: `${id.slice(0, 2)}.png`,
  mimeType: 'image/png',
  sizeBytes: 10,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('CommentShots', () => {
  it('shows thumbnails for referenced images and jumps to the attachments anchor', () => {
    const onJump = vi.fn();
    render(
      <CommentShots
        body={`Fertig attachment:HIVE-1/${ID1} und attachment:HIVE-1/${ID2}`}
        list={[att(ID1, { hasThumbnail: true }), att(ID2)]}
        onJump={onJump}
      />,
    );
    const imgs = screen.getAllByRole('img');
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.getAttribute('src')).toBe(`/api/attachments/${ID1}/thumbnail`);
    expect(imgs[1]!.getAttribute('src')).toBe(`/api/attachments/${ID2}`);
    const link = screen.getAllByRole('link')[0]!;
    expect(link.getAttribute('href')).toBe('#anhaenge');
    fireEvent.click(link);
    expect(onJump).toHaveBeenCalled();
  });

  it('jumpToAttachments sets the anchor and scrolls to the section', () => {
    vi.useFakeTimers();
    const target = document.createElement('section');
    target.id = 'anhaenge';
    target.scrollIntoView = vi.fn();
    document.body.appendChild(target);
    jumpToAttachments(true);
    vi.runAllTimers();
    expect(window.location.hash).toBe('#anhaenge');
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto' });
    target.remove();
    vi.useRealTimers();
  });

  it('renders nothing for plain text comments', () => {
    const { container } = render(<CommentShots body="Nur Text" list={[att(ID1)]} onJump={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });
});
