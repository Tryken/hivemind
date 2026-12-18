import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { AgentPromptVersion, LibraryAgent } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { AgentDetailPage } from './AgentDetailPage';
import { levelsOf, templateOf, toolsOf } from '../components/agent-permissions';

const agent: LibraryAgent = {
  id: 'a1',
  name: 'Helfer',
  builtinRole: null,
  basePrompt: 'Version drei',
  modelRule: { model: 'sonnet', modelTiers: [] },
  permissions: { tools: ['Read', 'Glob', 'Grep'], commands: [], maxTurns: 40, maxTokensPerTicket: 0 },
  runLocation: 'local',
  slotReserve: 0,
  slotMax: null,
  projectCount: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const versions: AgentPromptVersion[] = [
  { id: 'v3', version: 3, prompt: 'Version drei', createdAt: '2026-03-01T00:00:00Z' },
  { id: 'v1', version: 1, prompt: 'Version eins', createdAt: '2026-01-01T00:00:00Z' },
];

const open = (over: Partial<LibraryAgent> = {}, extra: Parameters<typeof mockApi>[0] = {}) => {
  const calls = mockApi({
    'GET /agents/:id': () => ({ ...agent, ...over }),
    'GET /agents/:id/versions': () => versions,
    'GET /agents/:id/column-prompts': () => [{ columnId: 'c1', columnName: 'Offen', projectKey: 'HIVE', prompt: 'Alt' }],
    'PUT /agents/:id/column-prompts/:columnId': (b) => ({ columnId: 'c1', columnName: 'Offen', projectKey: 'HIVE', ...(b as object) }),
    'PATCH /agents/:id': (b) => ({ ...agent, ...over, ...(b as object) }),
    ...extra,
  });
  renderAt(<AgentDetailPage />, '/agents/a1', '/agents/:agentId');
  return calls;
};

describe('AgentDetailPage', () => {
  it('shows skeleton, then error with retry', async () => {
    mockApi({ 'GET /agents/:id': () => status(500), 'GET /agents/:id/versions': () => [] });
    renderAt(<AgentDetailPage />, '/agents/a1', '/agents/:agentId');
    expect(screen.getByLabelText('Lädt')).toBeTruthy();
    expect(await screen.findByText('Das hat nicht geklappt')).toBeTruthy();
  });

  it('edits and saves a column prompt', async () => {
    const calls = open();
    const field = await screen.findByLabelText('HIVE · Offen');
    fireEvent.change(field, { target: { value: 'Neu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(JSON.stringify(calls)).toContain('Neu'));
  });

  it('shows empty state for an unknown agent', async () => {
    mockApi({ 'GET /agents/:id': () => status(404), 'GET /agents/:id/versions': () => [] });
    renderAt(<AgentDetailPage />, '/agents/a1', '/agents/:agentId');
    expect(await screen.findByText('Agent nicht gefunden')).toBeTruthy();
  });

  it('saves a changed prompt', async () => {
    const calls = open();
    const box = await screen.findByLabelText('Basis-Prompt');
    fireEvent.change(box, { target: { value: 'Neu' } });
    fireEvent.click(screen.getByText('Prompt speichern'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ basePrompt: 'Neu' }));
  });

  it('resets to an old version after confirmation', async () => {
    const calls = open({}, { 'POST /agents/:id/reset-prompt': () => ({ ...agent, basePrompt: 'Version eins' }) });
    fireEvent.click(await screen.findByText('v1'));
    fireEvent.click(screen.getByText('Zurücksetzen auf v1'));
    fireEvent.click(screen.getByText('Jetzt zurücksetzen'));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('reset-prompt'))?.body).toEqual({ version: 1 }));
  });

  it('applies a template, changes a level and keeps Erweitert collapsed until opened', async () => {
    const calls = open();
    await screen.findByText('Berechtigungen');
    expect(screen.queryByLabelText('Werkzeuge')).toBeNull();
    fireEvent.change(screen.getByLabelText('Vorlage'), { target: { value: 'full' } });
    fireEvent.click(screen.getByText('Berechtigungen speichern'));
    await waitFor(() => {
      const body = calls.find((c) => c.method === 'PATCH')?.body as { permissions: { tools: string[] } };
      expect(body.permissions.tools).toContain('Bash');
    });
    fireEvent.click(screen.getByText('Erweitert'));
    expect(screen.getByLabelText('Werkzeuge')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('radio', { name: 'Aus' })[0]!);
    expect(screen.getByLabelText('Vorlage')).toHaveProperty('value', 'custom');
  });

  it('edits slots and blocks reserve above max', async () => {
    const calls = open();
    fireEvent.change(await screen.findByLabelText('Reservierte Plätze'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Höchstens'), { target: { value: '2' } });
    expect(screen.getByText('Reservierte Plätze dürfen das Maximum nicht übersteigen')).toBeTruthy();
    expect(screen.getByText('Slots speichern').closest('button')!.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Höchstens'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Laufort'), { target: { value: 'server' } });
    fireEvent.click(screen.getByText('Slots speichern'));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ slotReserve: 3, slotMax: 5, runLocation: 'server' }),
    );
  });

  it('locks the run location for repo agents', async () => {
    open({ builtinRole: 'developer' });
    expect((await screen.findByLabelText('Laufort')).hasAttribute('disabled')).toBe(true);
  });

  it('maps tools to levels and templates', () => {
    expect(levelsOf(['Read', 'Glob', 'Grep']).files).toBe('read');
    expect(templateOf(toolsOf({ files: 'write', shell: 'off', web: 'read' }))).toBe('editor');
    expect(templateOf(['Foo'])).toBe('custom');
  });
});
