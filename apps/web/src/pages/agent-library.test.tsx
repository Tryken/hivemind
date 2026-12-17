import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { LibraryAgent } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { AgentLibraryPage } from './AgentLibraryPage';
import { toast } from '../ui/toast';

afterEach(() => {
  vi.unstubAllGlobals();
  toast.clear();
});

const agent = (over: Partial<LibraryAgent> = {}): LibraryAgent => ({
  id: 'a1',
  name: 'Entwickler',
  builtinRole: 'developer',
  basePrompt: '',
  modelRule: { model: 'sonnet', modelTiers: [] },
  permissions: { tools: [], commands: [], maxTurns: 40, maxTokensPerTicket: 0 },
  runLocation: 'local',
  slotReserve: 0,
  slotMax: null,
  projectCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
});

describe('AgentLibraryPage', () => {
  it('lists agents with project usage', async () => {
    mockApi({ 'GET /agents': () => [agent(), agent({ id: 'a2', name: 'Eigen', builtinRole: null, projectCount: 0 })] });
    renderAt(<AgentLibraryPage />, '/agents/bibliothek');
    expect(await screen.findByText('Entwickler')).toBeTruthy();
    expect(screen.getByText('In 3 Projekten')).toBeTruthy();
    expect(screen.getByText('Nicht verwendet')).toBeTruthy();
    expect(screen.getByText('Standard')).toBeTruthy();
  });

  it('shows empty and error states', async () => {
    mockApi({ 'GET /agents': () => [] });
    const first = renderAt(<AgentLibraryPage />, '/x');
    expect(await screen.findByText('Noch keine Agenten')).toBeTruthy();
    first.unmount();
    mockApi({ 'GET /agents': () => status(500, 'kaputt') });
    renderAt(<AgentLibraryPage />, '/x');
    expect(await screen.findByText('kaputt')).toBeTruthy();
  });

  it('creates an agent', async () => {
    const calls = mockApi({
      'GET /agents': () => [],
      'POST /agents': () => agent({ id: 'n1', name: 'Neu', builtinRole: null }),
    });
    renderAt(<AgentLibraryPage />, '/x');
    fireEvent.click((await screen.findAllByText('Agent anlegen'))[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.change(screen.getByLabelText('Basis-Prompt'), { target: { value: 'Tu was' } });
    fireEvent.click(screen.getByText('Auf dem Server'));
    fireEvent.click(screen.getByText('Anlegen'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/agents')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ name: 'Neu', basePrompt: 'Tu was', runLocation: 'server', modelRule: { model: 'sonnet' } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the server error at the name field', async () => {
    mockApi({ 'GET /agents': () => [], 'POST /agents': () => status(409, 'Name existiert schon') });
    renderAt(<AgentLibraryPage />, '/x');
    fireEvent.click((await screen.findAllByText('Agent anlegen'))[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Neu' } });
    fireEvent.click(screen.getByText('Anlegen'));
    expect(await screen.findByText('Name existiert schon')).toBeTruthy();
  });

  it('duplicates an agent and reports it', async () => {
    const calls = mockApi({
      'GET /agents': () => [agent()],
      'POST /agents/:id/duplicate': () => agent({ id: 'c1', name: 'Entwickler (Kopie)', builtinRole: null }),
    });
    renderAt(<AgentLibraryPage />, '/x');
    fireEvent.click(await screen.findByLabelText('Entwickler duplizieren'));
    await waitFor(() => expect(calls.some((c) => c.path === '/agents/a1/duplicate')).toBe(true));
    await waitFor(() => expect(toast.items().some((t) => t.title.includes('Entwickler (Kopie)'))).toBe(true));
  });

  it('reports a failed duplicate', async () => {
    mockApi({ 'GET /agents': () => [agent()], 'POST /agents/:id/duplicate': () => status(500) });
    renderAt(<AgentLibraryPage />, '/x');
    fireEvent.click(await screen.findByLabelText('Entwickler duplizieren'));
    await waitFor(() => expect(toast.items().some((t) => t.tone === 'error')).toBe(true));
  });
});
