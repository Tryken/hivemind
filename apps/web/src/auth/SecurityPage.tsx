import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import type { TotpSetupResponse } from '@ab/shared';
import { authApi, useMe } from '../api/auth';
import { ApiError } from '../api/client';
import { Button, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

/** Two-factor setup (F-32): QR code, confirm with a code, all other sessions get signed out. */
export function SecurityPage() {
  const me = useMe();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [setup, setSetup] = useState<TotpSetupResponse>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    try {
      setSetup(await authApi.startTotp());
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await authApi.enableTotp(String(new FormData(e.currentTarget).get('code')).replace(/\s/g, ''));
      setSetup(undefined);
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('Zwei-Faktor-Anmeldung ist aktiv', 'Andere Sitzungen wurden abgemeldet.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6 px-6 py-8">
      <h1 className="title m-0">Sicherheit</h1>
      {params.get('welcome') && !me.data?.totpEnabled && (
        <p className="m-0 rounded-md bg-accent-soft px-3 py-2 text-accent-text">
          Dein Konto steht. Richte jetzt noch die Zwei-Faktor-Anmeldung ein.
        </p>
      )}
      <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center gap-3">
          <ShieldCheck size={20} className={me.data?.totpEnabled ? 'text-done' : 'text-ink-muted'} />
          <div className="flex-1">
            <div className="heading">Zwei-Faktor-Anmeldung</div>
            {me.isPending ? (
              <Skeleton className="mt-1 w-40" />
            ) : (
              <div className="small text-ink-muted">
                {me.data?.totpEnabled ? 'Aktiv. Beim Anmelden fragen wir nach dem Code.' : 'Noch nicht eingerichtet.'}
              </div>
            )}
          </div>
          {!me.data?.totpEnabled && !setup && (
            <Button variant="primary" onClick={start} loading={busy}>
              Einrichten
            </Button>
          )}
        </div>
        {setup && (
          <form onSubmit={confirm} className="flex flex-col gap-4 border-t border-line pt-4">
            <p className="m-0 text-ink-muted">
              Scanne den Code mit einer Authenticator-App und gib den angezeigten Code ein.
            </p>
            <img
              src={setup.qrDataUrl}
              alt="QR-Code für die Authenticator-App"
              width={200}
              height={200}
              className="rounded-md bg-ink p-2"
            />
            <details className="small text-ink-muted">
              <summary className="cursor-pointer">QR-Code geht nicht? Schlüssel anzeigen</summary>
              <code className="mono mt-2 block break-all">{new URL(setup.otpauthUri).searchParams.get('secret')}</code>
            </details>
            <Field label="Code aus der App" error={error}>
              <Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" />
            </Field>
            <Button type="submit" variant="primary" loading={busy} className="self-start">
              Aktivieren
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
