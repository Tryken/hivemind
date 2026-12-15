import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderAt } from '../test-utils';
import { GithubAccountsCard } from './GithubAccountsCard';

const account = { id: '11111111-1111-4111-8111-111111111111', label: 'Privat', login: 'sven', tokenTail: 'a91f', checkStatus: 'ok', checkedAt: null };
const project = { id: 'p1', key: 'HIVE', name: 'Hivemind', githubAccountId: account.id, paused: false, machineId: null, runLocation: 'local' };

describe('GithubAccountsCard', () => {
  it('lists accounts with token tail and warns before removing a used account', async () => {
    mockApi({ 'GET /github/accounts': () => [account], 'GET /projects': () => [project] });
    renderAt(<GithubAccountsCard />, '/');
    expect(await screen.findByText('…a91f')).toBeTruthy();
    expect(await screen.findByText('1 Projekt')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(screen.getByText(/Diesen Account nutzen Hivemind/)).toBeTruthy();
  });

  it('shows the empty state and a never prefilled token field', async () => {
    mockApi({ 'GET /github/accounts': () => [], 'GET /projects': () => [] });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Account hinzufügen' }));
    expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
  });
});
