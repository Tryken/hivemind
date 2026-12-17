import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AgentPromptVersion, LibraryAgent, SetupChatState } from '@ab/shared';
import { AgentSetupChat } from './AgentSetupChat';
import { agentSetupApi } from '../api/agentSetup';
import { diffConfigs, diffLines } from '../lib/agentDiff';

const agent: LibraryAgent = {
  id: 'a1',
  name: 'Reviewer',
  builtinRole: 'reviewer',
  basePrompt: 'Prüfe jede Änderung.\nNenne Probleme kurz.',
  modelRule: { model: 'sonnet', modelTiers: [] },
  permissions: { tools: [], commands: [], maxTurns: 40, maxTokensPerTicket: 0 },
  runLocation: 'local',
  slotReserve: 0,
  slotMax: null,
  projectCount: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const versions: AgentPromptVersion[] = [
  { id: 'v2', version: 2, prompt: agent.basePrompt, createdAt: '2026-01-02T10:00:00Z' },
  { id: 'v1', version: 1, prompt: 'Alt', createdAt: '2026-01-01T10:00:00Z' },
];
const chat: SetupChatState = {
  busy: false,
  messages: [
    { id: 'm1', author: 'user', body: 'Strenger bitte', createdAt: '', proposal: null },
    {
      id: 'm2',
      author: 'orchestrator',
      body: 'Vorschlag bereit',
      createdAt: '',
      proposal: { id: 'p1', version: 3, status: 'open', patch: { basePrompt: 'Prüfe jede Änderung.\nNenne jedes Problem mit Zeile.' } },
    },
  ],
};

function mount() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AgentSetupChat agentId="a1" />
    </QueryClientProvider>,
  );
}

describe('AgentSetupChat (HIVE-215)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(agentSetupApi, 'agent').mockResolvedValue(agent);
    vi.spyOn(agentSetupApi, 'chat').mockResolvedValue(chat);
    vi.spyOn(agentSetupApi, 'versions').mockResolvedValue(versions);
  });

  it('zeigt den Vorschlag als Diff, ohne die Fassung zu ändern', async () => {
    const apply = vi.spyOn(agentSetupApi, 'apply');
    const restore = vi.spyOn(agentSetupApi, 'restore');
    mount();
    expect(await screen.findByText('Vorschlag für Fassung 3')).toBeTruthy();
    expect(screen.getByText('Vorschlag, noch nicht übernommen')).toBeTruthy();
    const diff = screen.getByLabelText('Diff');
    expect(diff.querySelectorAll('[data-kind="add"]').length).toBe(1);
    expect(diff.querySelectorAll('[data-kind="del"]').length).toBe(1);
    expect(apply).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it('übernimmt erst nach Klick auf Übernehmen', async () => {
    const apply = vi.spyOn(agentSetupApi, 'apply').mockResolvedValue(agent);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('a1', 'p1'));
  });

  it('Verwerfen ändert keine Fassung', async () => {
    const apply = vi.spyOn(agentSetupApi, 'apply');
    const discard = vi.spyOn(agentSetupApi, 'discard').mockResolvedValue({});
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(discard).toHaveBeenCalledWith('a1', 'p1'));
    expect(apply).not.toHaveBeenCalled();
  });

  it('stellt eine frühere Fassung nach Rückfrage wieder her', async () => {
    const restore = vi.spyOn(agentSetupApi, 'restore').mockResolvedValue(agent);
    mount();
    await screen.findByText('Fassung 1');
    fireEvent.click(screen.getByRole('button', { name: 'Auswählen' }));
    fireEvent.click(screen.getByRole('button', { name: /Wiederherstellen/ }));
    expect(restore).not.toHaveBeenCalled();
    const dlg = screen.getByRole('dialog', { name: 'Fassung wiederherstellen' });
    fireEvent.click(dlg.querySelectorAll('button')[1]!);
    await waitFor(() => expect(restore).toHaveBeenCalledWith('a1', 1));
  });

  it('zeigt den Fehlerzustand', async () => {
    vi.spyOn(agentSetupApi, 'chat').mockRejectedValue(new Error('x'));
    mount();
    expect(await screen.findByText(/Chat lässt sich nicht laden/)).toBeTruthy();
  });

  it('zeigt den leeren Zustand', async () => {
    vi.spyOn(agentSetupApi, 'chat').mockResolvedValue({ messages: [], busy: false });
    mount();
    expect(await screen.findByText('Noch keine Unterhaltung')).toBeTruthy();
  });
});

describe('AgentSetupChat Senden und Reiter (HIVE-215)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(agentSetupApi, 'agent').mockResolvedValue(agent);
    vi.spyOn(agentSetupApi, 'chat').mockResolvedValue({ messages: [], busy: true });
    vi.spyOn(agentSetupApi, 'versions').mockResolvedValue(versions);
  });

  it('sendet, meldet Fehler und sendet erneut', async () => {
    const send = vi
      .spyOn(agentSetupApi, 'send')
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue({ messages: [], busy: true });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Strenger prüfen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Senden' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut senden' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith('a1', 'Strenger prüfen');
    expect(screen.getByLabelText('Orchestrator schreibt')).toBeTruthy();
  });

  it('wechselt auf dem Handy zwischen Chat und Fassungen', async () => {
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'Fassungen' }));
    expect(screen.getByRole('tab', { name: 'Fassungen' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
  });

  it('bricht die Rückfrage ab', async () => {
    mount();
    await screen.findByText('Fassung 1');
    fireEvent.click(screen.getByRole('button', { name: 'Auswählen' }));
    fireEvent.click(screen.getByRole('button', { name: /Wiederherstellen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('zeigt Fehler beim Übernehmen', async () => {
    vi.spyOn(agentSetupApi, 'chat').mockResolvedValue(chat);
    vi.spyOn(agentSetupApi, 'apply').mockRejectedValue(new Error('x'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }));
    expect(await screen.findByText(/Übernehmen fehlgeschlagen/)).toBeTruthy();
  });
});

describe('agentDiff', () => {
  it('diffLines und diffConfigs', () => {
    expect(diffLines(['a', 'b'], ['a', 'c']).map((l) => l.kind)).toEqual(['same', 'del', 'add']);
    expect(diffConfigs(agent, agent)).toEqual([]);
    const d = diffConfigs(agent, { ...agent, modelRule: { model: 'opus', modelTiers: [] } });
    expect(d.map((f) => f.field)).toEqual(['Modell']);
  });
});
