import { useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectSettings } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { GithubSection } from './GithubSection';
import { GithubAccountsCard } from './GithubAccountsCard';

const account = { id: '11111111-1111-4111-8111-111111111111', label: 'Privat', login: 'sven', tokenTail: 'a91f', checkStatus: 'ok', checkedAt: null, tokenExpiresAt: null };
const repos = { items: [{ fullName: 'sven/hive', defaultBranch: 'main' }, { fullName: 'sven/other', defaultBranch: 'trunk' }], hasMore: true };
const REPOS = 'GET /github/accounts/:id/repos\\?perPage=50.*';

const settings = (over: Partial<ProjectSettings> = {}) =>
  ({ key: 'HIVE', githubAccountId: null, githubRepo: null, githubBaseBranch: null, ...over }) as unknown as ProjectSettings;

function Harness({ s }: { s: ProjectSettings }) {
  const [dirty, setDirty] = useState(false);
  const saveRef = useRef<(() => Promise<boolean>) | null>(null);
  return <GithubSection settings={s} guard={{ dirty, setDirty, saveRef }} />;
}

describe('GithubSection', () => {
  it('shows the empty state without accounts', async () => {
    mockApi({ 'GET /github/accounts': () => [], 'GET /projects/HIVE/github/suggestion': () => ({ suggestion: null }) });
    renderAt(<Harness s={settings()} />, '/');
    expect(await screen.findByText('Noch kein GitHub-Account')).toBeTruthy();
  });

  it('shows the error state', async () => {
    mockApi({ 'GET /github/accounts': () => status(500, 'kaputt'), 'GET /projects/HIVE/github/suggestion': () => ({ suggestion: null }) });
    renderAt(<Harness s={settings()} />, '/');
    expect(await screen.findByText(/kaputt/)).toBeTruthy();
  });

  it('picks account and repo, warns on mismatch and saves', async () => {
    const calls = mockApi({
      'GET /github/accounts': () => [account],
      [REPOS]: () => repos,
      'GET /projects/HIVE/github/suggestion': () => ({ suggestion: 'other/thing' }),
      'PUT /projects/HIVE/github': () => ({}),
      'GET /projects': () => [],
    });
    renderAt(<Harness s={settings()} />, '/');
    await userEvent.click(await screen.findByLabelText(/Account von sven \(privat\)/));
    await userEvent.type(screen.getByPlaceholderText('owner/name suchen'), 'hive');
    // Entprellte Suche abwarten, sonst wird der Treffer während des Klicks neu gerendert.
    await new Promise((r) => setTimeout(r, 600));
    await userEvent.click(await screen.findByRole('button', { name: /sven\/hive/ }));
    await waitFor(() =>
      expect((screen.getByLabelText('Basis-Branch') as HTMLInputElement).value).toBe('main'),
    );
    expect(await screen.findByText(/verweist auf other\/thing/)).toBeTruthy();
    expect(screen.getByText('Ungespeicherte Änderungen')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('Basis-Branch'));
    await userEvent.type(screen.getByLabelText('Basis-Branch'), 'develop');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      githubAccountId: account.id,
      githubRepo: 'sven/hive',
      githubBaseBranch: 'develop',
    });
  });

  it('refuses to save an account without repository', async () => {
    mockApi({ 'GET /github/accounts': () => [account], [REPOS]: () => repos, 'GET /projects/HIVE/github/suggestion': () => ({ suggestion: null }) });
    renderAt(<Harness s={settings()} />, '/');
    await userEvent.click(await screen.findByLabelText(/Account von sven \(privat\)/));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(/Wähle ein Repository/)).toBeTruthy();
  });

  it('saves "Keiner", resets and shows empty repo results and server errors', async () => {
    mockApi({
      'GET /github/accounts': () => [account],
      [REPOS]: () => ({ items: [], hasMore: false }),
      'GET /projects/HIVE/github/suggestion': () => ({ suggestion: null }),
      'PUT /projects/HIVE/github': () => status(400, 'Ungültig'),
    });
    renderAt(<Harness s={settings({ githubAccountId: account.id, githubRepo: 'sven/hive', githubBaseBranch: 'main' })} />, '/');
    expect(await screen.findByText(/Keine Treffer/)).toBeTruthy();
    await userEvent.click(screen.getByLabelText(/Kein Account/));
    expect(screen.getByText('Ungespeicherte Änderungen')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(screen.queryByText('Ungespeicherte Änderungen')).toBeNull();
    await userEvent.click(screen.getByLabelText(/Kein Account/));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Ungültig')).toBeTruthy();
  });

  it('shows the repo error state', async () => {
    mockApi({
      'GET /github/accounts': () => [account],
      [REPOS]: () => status(502, 'GitHub down'),
      'GET /projects/HIVE/github/suggestion': () => ({ suggestion: null }),
    });
    renderAt(<Harness s={settings({ githubAccountId: account.id, githubRepo: 'sven/hive', githubBaseBranch: 'main' })} />, '/');
    expect(await screen.findByText(/GitHub down/)).toBeTruthy();
  });
});

describe('GithubAccountsCard actions', () => {
  it('checks a token and shows the result', async () => {
    mockApi({
      'GET /github/accounts': () => [account],
      'GET /projects': () => [],
      'POST /github/accounts/:id/check': () => ({ ok: true, message: 'Token gültig für sven' }),
    });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Token prüfen' }));
    expect(await screen.findByText('Token gültig für sven')).toBeTruthy();
  });

  it('shows a check error', async () => {
    mockApi({
      'GET /github/accounts': () => [account],
      'GET /projects': () => [],
      'POST /github/accounts/:id/check': () => status(500, 'nope'),
    });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Token prüfen' }));
    expect(await screen.findByText('nope')).toBeTruthy();
  });

  it('adds an account', async () => {
    const calls = mockApi({
      'GET /github/accounts': () => [account],
      'GET /projects': () => [],
      'POST /github/accounts': () => account,
    });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Account hinzufügen' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Account hinzufügen' })[0]!);
    expect(await screen.findByText(/Gib eine Bezeichnung/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Bezeichnung'), 'Neu');
    await userEvent.type(screen.getByLabelText('Token'), 'github_pat_abc123');
    await userEvent.click(screen.getAllByRole('button', { name: 'Account hinzufügen' })[0]!);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
  });

  it('confirms removal and shows errors', async () => {
    const calls = mockApi({
      'GET /github/accounts': () => [account],
      'GET /projects': () => [],
      'DELETE /github/accounts/:id': () => ({}),
    });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen' }));
    expect(screen.getByText(/Kein Projekt nutzt/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Account entfernen' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('shows the error state', async () => {
    mockApi({ 'GET /github/accounts': () => status(500, 'Boom'), 'GET /projects': () => [] });
    renderAt(<GithubAccountsCard />, '/');
    expect(await screen.findByText(/Boom/)).toBeTruthy();
  });
});
