import { describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { mockApi, renderAt } from '../test-utils';
import { BoardPage } from './BoardPage';
import { board as makeBoard } from '../board/logic.test';

function open() {
  const b = makeBoard();
  mockApi({
    'GET /projects/CBS/board': () => b,
    'GET /projects/CBS/runs': () => [],
    'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
    'GET /tickets/:key/runs': () => [],
    'GET /tickets/:key': () => ({
      ticket: b.tickets[0]!,
      comments: [],
      attachments: [],
      usage: undefined,
    }),
  });
  renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
}

describe('TicketPanel Handy-Vollbild', () => {
  it('ist unter Desktop-Breite Vollbild und ab Desktop ein Seitenpanel', async () => {
    open();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('fixed inset-0');
    expect(dialog.className).toContain('md:absolute');
    expect(dialog.className).toContain('md:max-w-[520px]');
  });

  it('zeigt einen Zurück-Knopf, der nur am Handy sichtbar ist und das Ticket schließt', async () => {
    open();
    const back = await screen.findByRole('button', { name: 'Zurück zum Board' });
    expect(back.className).toContain('md:hidden');
    fireEvent.click(back);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('macht Weiter und Verschieben nach mindestens 44px hoch', async () => {
    open();
    const move = await screen.findByRole('button', { name: 'Verschieben nach …' });
    expect(move.className).toContain('max-md:!h-11');
    const next = await screen.findByRole('button', { name: /^Weiter nach/ });
    expect(next.className).toContain('max-md:!h-11');
  });

  it('öffnet das Verschieben-Menü', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Verschieben nach …' }));
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});
