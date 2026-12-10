import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { mockApi, renderAt, status } from '../test-utils';
import { NOT_SIGNED_IN } from '@ab/shared';
import { COOKIE_DROPPED, SetupPage } from './AuthPages';
import { SecurityPage } from './SecurityPage';

afterEach(() => vi.unstubAllGlobals());

describe('SetupPage', () => {
  it('validates locally, then creates the account', async () => {
    const calls = mockApi({
      'POST /auth/setup': () => ({ mfaRequired: false }),
      'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
    });
    renderAt(<SetupPage />, '/setup', '/setup');
    fireEvent.change(screen.getByLabelText('Benutzername'), { target: { value: 'sv' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'kurz' } });
    fireEvent.change(screen.getByLabelText('Passwort wiederholen'), { target: { value: 'anders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Konto anlegen' }));
    expect(screen.getByText(/Drei bis 40 Zeichen/)).toBeTruthy();
    expect(screen.getByText(/Mindestens 12 Zeichen, gern/)).toBeTruthy();
    expect(screen.getByText('Die Passwörter stimmen nicht überein')).toBeTruthy();
    expect(calls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'a-long-passphrase' } });
    fireEvent.change(screen.getByLabelText('Passwort wiederholen'), { target: { value: 'a-long-passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Konto anlegen' }));
    await screen.findByTestId('elsewhere');
  });

  it('explains a dropped session cookie instead of bouncing back', async () => {
    mockApi({
      'POST /auth/setup': () => ({ mfaRequired: false }),
      'GET /auth/me': () => status(401, NOT_SIGNED_IN),
    });
    renderAt(<SetupPage />, '/setup');
    fireEvent.change(screen.getByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'a-long-passphrase' } });
    fireEvent.change(screen.getByLabelText('Passwort wiederholen'), { target: { value: 'a-long-passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Konto anlegen' }));
    expect(await screen.findByText(COOKIE_DROPPED)).toBeTruthy();
  });

  it('shows a server error', async () => {
    mockApi({ 'POST /auth/setup': () => status(409, 'Es gibt bereits ein Konto') });
    renderAt(<SetupPage />, '/setup');
    fireEvent.change(screen.getByLabelText('Benutzername'), { target: { value: 'sven' } });
    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'a-long-passphrase' } });
    fireEvent.change(screen.getByLabelText('Passwort wiederholen'), { target: { value: 'a-long-passphrase' } });
    fireEvent.click(screen.getByRole('button', { name: 'Konto anlegen' }));
    expect(await screen.findByText('Es gibt bereits ein Konto')).toBeTruthy();
  });
});

describe('SecurityPage', () => {
  it('sets up two-factor authentication', async () => {
    let enabled = false;
    mockApi({
      'GET /auth/me': () => ({ username: 'sven', totpEnabled: enabled }),
      'POST /auth/totp/setup': () => ({
        otpauthUri: 'otpauth://totp/Hivemind:sven?secret=ABC&issuer=Hivemind',
        qrDataUrl: 'data:image/png;base64,x',
      }),
      'POST /auth/totp/enable': (b) =>
        (b as { code: string }).code === '123456' ? ((enabled = true), undefined) : status(401, 'Code ungültig'),
    });
    renderAt(<SecurityPage />, '/settings/security?welcome=1');
    expect(await screen.findByText(/Dein Konto steht/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Einrichten' }));
    expect(await screen.findByAltText('QR-Code für die Authenticator-App')).toBeTruthy();
    expect(screen.getByText('ABC')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Code aus der App'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }));
    expect(await screen.findByText('Code ungültig')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Code aus der App'), { target: { value: '123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }));
    expect(await screen.findByText('Aktiv. Beim Anmelden fragen wir nach dem Code.')).toBeTruthy();
  });

  it('reports an unreachable server', async () => {
    mockApi({
      'GET /auth/me': () => ({ username: 'sven', totpEnabled: false }),
      'POST /auth/totp/setup': () => ({ otpauthUri: 'otpauth://totp/x?secret=A', qrDataUrl: 'data:,' }),
    });
    renderAt(<SecurityPage />, '/settings/security');
    fireEvent.click(await screen.findByRole('button', { name: 'Einrichten' }));
    await screen.findByLabelText('Code aus der App');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }));
    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
  });
});
