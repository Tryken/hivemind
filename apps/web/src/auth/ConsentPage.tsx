import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { AuthorizeParams } from '@ab/shared';
import { useMe } from '../api/auth';
import { ApiError } from '../api/client';
import { oauthApi } from '../api/oauth';
import { Button, ErrorState, Skeleton } from '../ui/components';
import { AuthCard } from './AuthPages';

/** Leaves the app for the client's redirect URI (Claude); a function so tests can replace it. */
export const leave = { to: (url: string) => window.location.assign(url) };

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

/** M9-A: "Zugriff erlauben" for the MCP connector. Login (with 2FA) happens first via the normal login page. */
export function ConsentPage() {
  const location = useLocation();
  const me = useMe();
  const unauth = me.isError && me.error instanceof ApiError && me.error.status === 401;
  const info = useQuery({
    queryKey: ['oauth-consent', location.search],
    queryFn: () => oauthApi.consent(location.search),
    enabled: me.isSuccess,
    retry: false,
  });
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<'allow' | 'deny'>();
  const [error, setError] = useState<string>();

  if (unauth) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;

  const decide = async (allow: boolean) => {
    setBusy(allow ? 'allow' : 'deny');
    setError(undefined);
    try {
      const params = Object.fromEntries(new URLSearchParams(location.search)) as unknown as AuthorizeParams;
      const res = await oauthApi.decide(params, allow, scope === 'all' ? null : picked);
      leave.to(res.redirect);
    } catch (err) {
      setError(message(err));
      setBusy(undefined);
    }
  };

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <AuthCard title="Zugriff erlauben" subtitle={me.data ? `Angemeldet als ${me.data.username}` : 'Hivemind'}>
      {me.isPending || info.isPending ? (
        <div className="flex flex-col gap-2" aria-label="Lädt">
          <Skeleton className="w-full" />
          <Skeleton className="w-2/3" />
        </div>
      ) : info.isError || me.isError ? (
        <ErrorState message={message(info.error ?? me.error)} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="m-0">
            <span className="body-strong">{info.data.clientName}</span> möchte dein Board lesen, Tickets anlegen und
            ändern, Rückfragen beantworten und Agenten starten.
          </p>
          <p className="small m-0 text-ink-muted">
            Danach geht es zurück zu <span className="mono text-ink">{info.data.redirectHost}</span>.
          </p>
          {info.data.loopbackOnly && (
            <p className="small m-0 flex gap-2 rounded-md bg-wait-soft px-3 py-2 text-wait">
              <AlertTriangle size={16} className="shrink-0" />
              Dieser Client läuft auf einem Rechner (z. B. Claude Code). Erlaube nur, wenn du die Anmeldung gerade selbst
              gestartet hast.
            </p>
          )}
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="small mb-2 p-0 text-ink-muted">Zugriff auf</legend>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} className="accent-accent" />
              Alle Projekte, auch neue
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="scope" checked={scope === 'some'} onChange={() => setScope('some')} className="accent-accent" />
              Nur ausgewählte Projekte
            </label>
            {scope === 'some' && (
              <div className="ml-6 flex flex-col gap-1">
                {info.data.projects.map((p) => (
                  <label key={p.id} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={picked.includes(p.id)}
                      onChange={() => toggle(p.id)}
                      className="h-4 w-4 accent-accent"
                    />
                    <span className="mono text-ink-muted">{p.key}</span> {p.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {error && <p className="small m-0 text-error">{error}</p>}
          <div className="flex gap-2">
            <Button
              variant="primary"
              className="flex-1 justify-center"
              loading={busy === 'allow'}
              disabled={!!busy || (scope === 'some' && picked.length === 0)}
              onClick={() => void decide(true)}
            >
              Zugriff erlauben
            </Button>
            <Button loading={busy === 'deny'} disabled={!!busy} onClick={() => void decide(false)}>
              Ablehnen
            </Button>
          </div>
          <p className="caption m-0 text-ink-faint">Du kannst den Zugriff jederzeit unter Sicherheit › Verbundene Apps trennen.</p>
        </div>
      )}
    </AuthCard>
  );
}
