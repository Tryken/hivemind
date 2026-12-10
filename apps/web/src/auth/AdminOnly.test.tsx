import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { mockApi, renderAt } from '../test-utils';
import { AdminOnly } from './AdminOnly';

afterEach(() => vi.unstubAllGlobals());

const ui = (
  <AdminOnly>
    <span>Nutzer verwalten</span>
  </AdminOnly>
);

describe('AdminOnly', () => {
  it('shows admin features to admins', async () => {
    mockApi({ 'GET /auth/me': () => ({ username: 'sven', totpEnabled: false, role: 'admin' }) });
    renderAt(ui, '/');
    expect(await screen.findByText('Nutzer verwalten')).toBeTruthy();
  });

  it('hides admin features from members', async () => {
    const calls = mockApi({ 'GET /auth/me': () => ({ username: 'eva', totpEnabled: false, role: 'member' }) });
    renderAt(ui, '/');
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByText('Nutzer verwalten')).toBeNull();
  });
});
