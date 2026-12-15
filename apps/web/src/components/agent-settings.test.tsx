import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { AgentRoleSettings, AgentSettings } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { toast } from '../ui/toast';
import { AgentSettingsCard } from './AgentSettingsCard';

const role = (over: Partial<AgentRoleSettings> = {}): AgentRoleSettings => ({
  enabled: true,
  runLocation: 'local',
  triggerColumn: null,
  maxTurns: 40,
  maxTokensPerTicket: 0,
  ...over,
});
const settings = (): AgentSettings => ({
  columns: ['Backlog', 'Bereit', 'Review'],
  roles: {
    orchestrator: role(),
    consultant: role({ triggerColumn: 'Backlog' }),
    developer: role({ triggerColumn: 'Bereit', maxTurns: 80 }),
    reviewer: role({ triggerColumn: 'Review' }),
    designer: role(),
  },
});
const mount = () => renderAt(<AgentSettingsCard projectKey="CBS" />, '/p/CBS/settings', '/p/:projectKey/settings');

describe('AgentSettingsCard', () => {
  it('saves switch, column, location and limits', async () => {
    const calls = mockApi({
      'GET /projects/CBS/agent-settings': settings,
      'PATCH /projects/CBS/agent-settings': settings,
    });
    mount();
    fireEvent.click(await screen.findByLabelText('Reviewer aktiv'));
    fireEvent.change(screen.getByLabelText('Startet in Spalte Designer'), { target: { value: 'Review' } });
    fireEvent.change(screen.getByLabelText('Läuft auf Consultant'), { target: { value: 'server' } });
    fireEvent.change(screen.getByLabelText('Max. Schritte Entwickler'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agenten speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const body = calls.find((c) => c.method === 'PATCH')!.body as AgentSettings;
    expect(body.roles.consultant.runLocation).toBe('server');
    expect(body.roles.orchestrator.runLocation).toBe('local');
    expect(screen.queryByLabelText('Läuft auf Entwickler')).toBeNull();
    expect(body.roles.reviewer.enabled).toBe(false);
    expect(body.roles.designer.triggerColumn).toBe('Review');
    expect(body.roles.developer.maxTurns).toBe(60);
  });

  it('sends no trigger column for the orchestrator and confirms the save', async () => {
    const calls = mockApi({
      'GET /projects/CBS/agent-settings': settings,
      'PATCH /projects/CBS/agent-settings': settings,
    });
    mount();
    fireEvent.change(await screen.findByLabelText('Läuft auf Orchestrator'), { target: { value: 'server' } });
    fireEvent.change(screen.getByLabelText('Läuft auf Consultant'), { target: { value: 'server' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agenten speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const body = calls.find((c) => c.method === 'PATCH')!.body as AgentSettings;
    expect('triggerColumn' in body.roles.orchestrator).toBe(false);
    expect(body.roles.orchestrator.runLocation).toBe('server');
    await waitFor(() => expect(toast.items().map((t) => t.title)).toContain('Agenten gespeichert'));
  });

  it('shows the server error on save', async () => {
    mockApi({
      'GET /projects/CBS/agent-settings': settings,
      'PATCH /projects/CBS/agent-settings': () => status(400, 'Spalte fehlt'),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Agenten speichern' }));
    expect(await screen.findByText('Spalte fehlt')).toBeTruthy();
  });

  it('shows an error state when loading fails', async () => {
    mockApi({ 'GET /projects/CBS/agent-settings': () => status(500, 'kaputt') });
    mount();
    expect(await screen.findByText('kaputt')).toBeTruthy();
  });
});
