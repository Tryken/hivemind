import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ProjectAgent } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { AgentColumnsCard } from './AgentColumnsCard';

const col = (id: string, name: string, position: number, kind: 'normal' | 'backlog' = 'normal') => ({
  id,
  projectId: 'p',
  name,
  position,
  triggerRole: null,
  queuePriority: 0,
  agentLimit: null,
  kind,
});
const board = () => ({ columns: [col('c1', 'Bereit', 1), col('c2', 'Review', 2), col('c3', 'Fertig', 3)], tickets: [] });
const agent = (over: Partial<ProjectAgent> = {}): ProjectAgent => ({
  linkId: 'l1',
  enabled: true,
  columns: [{ columnId: 'c1', prompt: 'Sei kurz' }],
  agent: {
    id: 'a1',
    name: 'Entwickler',
    builtinRole: 'developer',
    basePrompt: '',
    modelRule: { model: 'sonnet', modelTiers: [] },
    permissions: { tools: [], commands: [], maxTurns: 40, maxTokensPerTicket: 0 },
    runLocation: 'local',
    slotReserve: 0,
    slotMax: null,
    projectCount: 1,
    createdAt: '',
    updatedAt: '',
  },
  ...over,
});
const mount = () => renderAt(<AgentColumnsCard projectKey="CBS" />, '/p/CBS/settings', '/p/:projectKey/settings');

describe('AgentColumnsCard', () => {
  it('assigns columns, edits column prompts and saves', async () => {
    const calls = mockApi({
      'GET /projects/CBS/board': board,
      'GET /projects/CBS/agents': () => [agent()],
      'PUT /projects/CBS/agents/a1/columns': () => agent(),
    });
    mount();
    fireEvent.change(await screen.findByLabelText('Spaltenprompt Entwickler · Bereit'), { target: { value: 'Neuer Text' } });
    fireEvent.click(screen.getByLabelText('Spalten für Entwickler'));
    fireEvent.click(screen.getByRole('option', { name: /Review/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Spalten speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      columns: [
        { columnId: 'c1', prompt: 'Neuer Text' },
        { columnId: 'c2', prompt: '' },
      ],
    });
  });

  it('shows the target column permission in the picker', async () => {
    mockApi({ 'GET /projects/CBS/board': board, 'GET /projects/CBS/agents': () => [agent()] });
    mount();
    fireEvent.click(await screen.findByLabelText('Spalten für Entwickler'));
    const bereit = screen.getByRole('option', { name: /Bereit/ });
    expect(bereit.textContent).toContain('darf verschieben');
    expect(screen.getByRole('option', { name: /Fertig/ }).textContent).toContain('nur lesen');
  });

  it('keeps the input and shows the error when saving fails', async () => {
    mockApi({
      'GET /projects/CBS/board': board,
      'GET /projects/CBS/agents': () => [agent()],
      'PUT /projects/CBS/agents/a1/columns': () => status(400, 'Zu lang'),
    });
    mount();
    fireEvent.change(await screen.findByLabelText('Spaltenprompt Entwickler · Bereit'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spalten speichern' }));
    expect(await screen.findByText('Zu lang')).toBeTruthy();
    expect((screen.getByLabelText('Spaltenprompt Entwickler · Bereit') as HTMLTextAreaElement).value).toBe('x');
  });

  it('shows an error state when loading fails', async () => {
    mockApi({ 'GET /projects/CBS/board': board, 'GET /projects/CBS/agents': () => status(500, 'kaputt') });
    mount();
    expect(await screen.findByText(/kaputt/)).toBeTruthy();
  });
});
