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

  it('HIVE-265: am Handy ist der Kopf einzeilig mit „…“-Menü und Weiter als eigener Balken', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      open();
      expect(await screen.findByRole('button', { name: /^Weiter nach/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Archivieren' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Ticket löschen' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Ticket-Aktionen' }));
      expect(screen.getByRole('menuitem', { name: /Archivieren/ })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: /Löschen/ })).toBeTruthy();
      expect(screen.getByText('Verschieben nach …')).toBeTruthy();
    } finally {
      window.matchMedia = original;
    }
  });

  it('öffnet das Verschieben-Menü', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Verschieben nach …' }));
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});
