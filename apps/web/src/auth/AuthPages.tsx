import { useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { NOT_SIGNED_IN, SetupInputSchema } from '@ab/shared';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { Button, Field, Input } from '../ui/components';

export function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-[380px] rounded-xl border border-line bg-surface-raised p-8 shadow-pop">
        <div className="mb-6 flex items-center gap-3">
          <img src="/icon.svg" alt="" width={32} height={32} />
          <div>
            <h1 className="title m-0">{title}</h1>
            <p className="small m-0 text-ink-muted">{subtitle}</p>
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}

export const COOKIE_DROPPED =
  'Die Anmeldung hat geklappt, aber dein Browser hat das Sitzungs-Cookie nicht gespeichert. Rufst du Hivemind über http statt https auf? Nutze die https-Adresse oder setze im Stack COOKIE_SECURE=auto.';

const message = (e: unknown) =>
  e instanceof ApiError
    ? e.status === 401 && e.message === NOT_SIGNED_IN
      ? COOKIE_DROPPED
      : e.message
    : 'Server nicht erreichbar';

/**
 * After login/setup the next request must carry the cookie; if not, say why instead of bouncing back.
 * The fresh answer replaces the cached 401 so the auth gate lets us through right away.
 */
async function confirmSession(qc: QueryClient): Promise<void> {
  const me = await authApi.me();
  qc.setQueryData(['me'], me);
  qc.removeQueries({ queryKey: ['auth-status'] });
}

/** P-07: password step, then the 6-digit code if 2FA is on. */
export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // back to where the login was asked for (e.g. the connector consent), never to another site
  const done = async () => {
    await confirmSession(qc);
    navigate(from?.startsWith('/') && !from.startsWith('//') ? from : '/', { replace: true });
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      if (step === 'password') {
        const res = await authApi.login(String(f.get('username')), String(f.get('password')));
        if (res.mfaRequired) setStep('code');
        else await done();
      } else {
        await authApi.verify(String(f.get('code')).replace(/\s/g, ''));
        await done();
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Hivemind" subtitle={step === 'password' ? 'Melde dich an' : 'Code aus deiner Authenticator-App'}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {step === 'password' ? (
          <>
            <Field label="Benutzername">
              <Input name="username" autoComplete="username" autoFocus required />
            </Field>
            <Field label="Passwort" error={error}>
              <Input name="password" type="password" autoComplete="current-password" required />
            </Field>
          </>
        ) : (
          <Field label="Sechsstelliger Code" error={error}>
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={7}
              placeholder="123 456"
            />
          </Field>
        )}
        <Button type="submit" variant="primary" loading={busy} className="justify-center">
          {step === 'password' ? 'Anmelden' : 'Bestätigen'}
        </Button>
      </form>
    </AuthCard>
  );
}

/** First start: create the owner account, then go straight to 2FA setup. */
export function SetupPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const input = { username: String(f.get('username')), password: String(f.get('password')) };
    const parsed = SetupInputSchema.safeParse(input);
    const next: Record<string, string> = {};
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        const k = String(i.path[0]);
        next[k] ??=
          k === 'password'
            ? 'Mindestens 12 Zeichen, gern eine Passphrase'
            : 'Drei bis 40 Zeichen: Buchstaben, Ziffern, Punkt, Minus, Unterstrich';
      }
    }
    if (input.password !== f.get('repeat')) next.repeat = 'Die Passwörter stimmen nicht überein';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await authApi.setup(input.username, input.password);
      await confirmSession(qc);
      navigate('/settings/security?welcome=1', { replace: true });
    } catch (err) {
      setErrors({ form: message(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Willkommen bei Hivemind" subtitle="Lege dein Konto an. Das geht nur einmal.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Benutzername" error={errors.username}>
          <Input name="username" autoComplete="username" autoFocus />
        </Field>
        <Field label="Passwort" error={errors.password} hint="Mindestens 12 Zeichen">
          <Input name="password" type="password" autoComplete="new-password" />
        </Field>
        <Field label="Passwort wiederholen" error={errors.repeat ?? errors.form}>
          <Input name="repeat" type="password" autoComplete="new-password" />
        </Field>
        <Button type="submit" variant="primary" loading={busy} className="justify-center">
          Konto anlegen
        </Button>
      </form>
    </AuthCard>
  );
}
