import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { mockApi, renderAt } from '../test-utils';
import { BoardPage } from './BoardPage';
import { board as makeBoard } from '../board/logic.test';
import { TokenMeter } from '../components/TokenMeter';

function open(usage: unknown) {
  const b = makeBoard();
  mockApi({
    'GET /projects/CBS/board': () => b,
    'GET /projects/CBS/runs': () => [],
    'GET /queue': () => ({ pausedUntil: null, running: 0, queued: 0 }),
    'GET /tickets/:key/runs': () => [],
    'GET /tickets/:key': () => ({ ticket: b.tickets[0]!, comments: [], attachments: [], usage }),
  });
  renderAt(<BoardPage />, '/p/CBS/t/CBS-1', '/p/:projectKey/t/:ticketKey');
}

describe('TicketPanel usage', () => {
  it('shows agent, branch and the token meter from the server', async () => {
    open({ tokensUsed: 42000, tokenBudget: 100000, agentRole: 'developer', agentStatus: 'running', branch: 'cbs-1-x' });
    expect(await screen.findByText('Entwickler (running)')).toBeTruthy();
    expect(screen.getByText('cbs-1-x')).toBeTruthy();
    const meter = within(screen.getByTestId('token-meter'));
    expect(meter.getByText('42.000 / 100.000')).toBeTruthy();
    expect(meter.getByRole('meter').getAttribute('aria-valuenow')).toBe('42');
  });

  it('shows empty hints without run, branch and budget', async () => {
    open({ tokensUsed: 0, tokenBudget: null, agentRole: null, agentStatus: null, branch: null });
    expect(await screen.findByText('Noch kein Lauf')).toBeTruthy();
    expect(screen.getByText('Noch kein Branch')).toBeTruthy();
    expect(screen.getByText('Kein Budget gesetzt')).toBeTruthy();
  });

  it('reports missing usage', async () => {
    open(undefined);
    expect(await screen.findByText('Verbrauch nicht verfügbar')).toBeTruthy();
  });
});

describe('TokenMeter motion', () => {
  it('animates the bar only when motion is allowed', () => {
    const { container } = renderAt(<TokenMeter used={5} limit={10} />, '/', '/');
    expect(container.querySelector('.motion-safe\\:transition-\\[width\\]')).toBeTruthy();
  });
});
