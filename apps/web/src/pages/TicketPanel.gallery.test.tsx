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

  it('is portaled to body and closes on backdrop click', () => {
    const onClose = vi.fn();
    renderAt(<Lightbox images={list} index={0} onIndex={vi.fn()} onClose={onClose} />, '/', '/');
    expect(screen.getByRole('dialog').parentElement).toBe(document.body);
    fireEvent.click(screen.getByTestId('viewer-image'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('viewer-stage'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('zooms by buttons and wheel, resets, and resets on paging', () => {
    const { rerender } = renderAt(<Lightbox images={list} index={0} onIndex={vi.fn()} onClose={vi.fn()} />, '/', '/');
    const zoom = () => screen.getByTestId('viewer-zoom').textContent;
    expect(zoom()).toBe('100 %');
    fireEvent.click(screen.getByRole('button', { name: 'Vergrößern' }));
    expect(zoom()).toBe('125 %');
    fireEvent.wheel(screen.getByTestId('viewer-stage'), { deltaY: -100 });
    expect(zoom()).toBe('156 %');
    fireEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    expect(zoom()).toBe('100 %');
    fireEvent.click(screen.getByRole('button', { name: 'Vergrößern' }));
    rerender(<Lightbox images={list} index={1} onIndex={vi.fn()} onClose={vi.fn()} />);
    expect(zoom()).toBe('100 %');
  });

  it('zooms with keys, traps Tab and pinches with two pointers', () => {
    renderAt(<Lightbox images={list} index={0} onIndex={vi.fn()} onClose={vi.fn()} />, '/', '/');
    const dialog = screen.getByRole('dialog');
    const zoom = () => screen.getByTestId('viewer-zoom').textContent;
    fireEvent.keyDown(dialog, { key: '+' });
    expect(zoom()).toBe('125 %');
    fireEvent.keyDown(dialog, { key: '-' });
    expect(zoom()).toBe('100 %');
    fireEvent.keyDown(dialog, { key: '+' });
    fireEvent.keyDown(dialog, { key: '0' });
    expect(zoom()).toBe('100 %');
    const buttons = screen.getAllByRole('button').filter((b) => !(b as HTMLButtonElement).disabled);
    buttons[buttons.length - 1]!.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);

    const stage = screen.getByTestId('viewer-stage');
    const ptr = (type: string, id: number, x: number) => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0 });
      Object.defineProperty(ev, 'pointerId', { value: id });
      fireEvent(stage, ev);
    };
    ptr('pointerdown', 1, 0);
    ptr('pointerdown', 2, 100);
    ptr('pointermove', 2, 200);
    expect(zoom()).toBe('200 %');
    ptr('pointercancel', 2, 200);
    ptr('pointerup', 1, 0);
  });

  it('has labelled icon controls, closes on a downward swipe and returns focus', () => {
    const onClose = vi.fn();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = renderAt(<Lightbox images={list} index={0} onIndex={vi.fn()} onClose={onClose} />, '/', '/');
    for (const n of ['Zurück', 'Weiter', 'Schließen', 'Bild 1 von 2']) {
      expect(screen.getByLabelText(n)).toBeTruthy();
    }
    const stage = screen.getByTestId('viewer-stage');
    const ptr = (type: string, x: number, y: number, pointerType = 'touch') => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      Object.defineProperty(ev, 'pointerType', { value: pointerType });
      fireEvent(stage, ev);
    };
    ptr('pointerdown', 100, 100);
    ptr('pointerup', 105, 150);
    expect(onClose).not.toHaveBeenCalled();
    ptr('pointerdown', 100, 100);
    ptr('pointerup', 105, 260);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('pans only when zoomed', () => {
    renderAt(<Lightbox images={list} index={0} onIndex={vi.fn()} onClose={vi.fn()} />, '/', '/');
    const stage = screen.getByTestId('viewer-stage');
    const img = screen.getByTestId('viewer-image');
    // jsdom has no PointerEvent: use mouse events with a pointerId
    const ptr = (type: string, x: number, y: number) => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      fireEvent(stage, ev);
    };
    const drag = () => {
      ptr('pointerdown', 0, 0);
      ptr('pointermove', 30, 20);
      ptr('pointerup', 30, 20);
    };
    drag();
    expect(img.style.transform).toContain('translate(0px, 0px)');
    fireEvent.click(screen.getByRole('button', { name: 'Vergrößern' }));
    drag();
    expect(img.style.transform).toContain('translate(30px, 20px)');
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
