import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { Attachment } from '@ab/shared';
import { mockApi, renderAt } from '../test-utils';
import { BeforeAfter, Gallery, Lightbox } from './TicketPanel';

const att = (id: string, fileName: string): Attachment => ({
  id,
  ticketId: 't1',
  fileName,
  mimeType: 'image/png',
  sizeBytes: 10,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const list = [att('a1', 'vorher.png'), att('a2', 'nachher.png')];

describe('Lightbox', () => {
  it('closes on Escape and pages with arrow keys', () => {
    const onClose = vi.fn();
    const onIndex = vi.fn();
    renderAt(<Lightbox images={list} index={0} onIndex={onIndex} onClose={onClose} />, '/', '/');
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(onIndex).toHaveBeenCalledWith(1);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Gallery', () => {
  it('shows an empty state without images', () => {
    mockApi({});
    renderAt(<Gallery list={[]} ticketKey="CBS-1" showFeedback />, '/', '/');
    expect(screen.getByText('Noch keine Bilder.')).toBeTruthy();
  });

  it('shows a skeleton until loaded and an error when the image fails', () => {
    mockApi({});
    const { container } = renderAt(<Gallery list={list} ticketKey="CBS-1" showFeedback />, '/', '/');
    expect(container.querySelector('.h-72')).toBeTruthy();
    const img = screen.getAllByRole('img', { name: 'vorher.png' })[0]!;
    fireEvent.load(img);
    expect(container.querySelector('.h-72.w-full:not(img)')).toBeNull();
    fireEvent.error(img);
    expect(screen.getByRole('alert').textContent).toContain('vorher.png');
  });
});

describe('BeforeAfter', () => {
  it('shows both images side by side, opens the lightbox and offers feedback only without a form', async () => {
    mockApi({});
    renderAt(<BeforeAfter list={list} ticketKey="CBS-1" showFeedback />, '/', '/');
    expect(screen.getByRole('button', { name: 'Passt' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Änderungen' }));
    expect(screen.getByLabelText('Gewünschte Änderungen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Vorher vergrößern' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('hides the feedback buttons when an agent form is open', () => {
    mockApi({});
    renderAt(<BeforeAfter list={list} ticketKey="CBS-1" showFeedback={false} />, '/', '/');
    expect(screen.queryByRole('button', { name: 'Passt' })).toBeNull();
  });
});
