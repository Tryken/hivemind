import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderAt } from '../test-utils';
import { GithubAccountsCard, expiryInfo } from './GithubAccountsCard';

const account = { id: '11111111-1111-4111-8111-111111111111', label: 'Privat', login: 'sven', tokenTail: 'a91f', checkStatus: 'ok', checkedAt: null, tokenExpiresAt: null };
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

  it('shows expiry as neutral, warning, today, expired or nothing', () => {
    const now = new Date('2026-12-15T10:00:00Z');
    expect(expiryInfo(null, now)).toBeNull();
    expect(expiryInfo('kaputt', now)).toBeNull();
    expect(expiryInfo('2027-06-30T12:00:00Z', now)).toEqual({ text: 'läuft am 30.06.2027 ab', tone: 'neutral' });
    expect(expiryInfo('2026-12-24T12:00:00Z', now)).toEqual({ text: 'läuft am 24.12.2026 ab (noch 9 Tage)', tone: 'warn' });
    expect(expiryInfo('2026-12-16T09:00:00Z', now)?.text).toBe('läuft am 16.12.2026 ab (noch 1 Tag)');
    expect(expiryInfo('2026-12-15T18:00:00Z', now)).toEqual({ text: 'läuft heute ab', tone: 'warn' });
    expect(expiryInfo('2026-11-30T12:00:00Z', now)).toEqual({ text: 'seit 30.11.2026 abgelaufen', tone: 'error' });
  });

  it('renders the expiry line on the card', async () => {
    mockApi({ 'GET /github/accounts': () => [{ ...account, tokenExpiresAt: '2000-01-01T00:00:00Z' }], 'GET /projects': () => [] });
    renderAt(<GithubAccountsCard />, '/');
    expect(await screen.findByText('seit 01.01.2000 abgelaufen')).toBeTruthy();
  });

  it('shows the empty state and a never prefilled token field', async () => {
    mockApi({ 'GET /github/accounts': () => [], 'GET /projects': () => [] });
    renderAt(<GithubAccountsCard />, '/');
    await userEvent.click(await screen.findByRole('button', { name: 'Account hinzufügen' }));
    expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
  });
});
