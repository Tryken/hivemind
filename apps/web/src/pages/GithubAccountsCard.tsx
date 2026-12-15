import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GithubAccountInputSchema, type GithubAccount, type GithubCheckStatus } from '@ab/shared';
import { ApiError } from '../api/client';
import { useProjects } from '../api/board';
import { githubApi, githubKeys, useGithubAccounts } from '../api/github';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';

const STATUS: Record<GithubCheckStatus, { text: string; dot: string }> = {
  unchecked: { text: 'Noch nicht geprüft', dot: 'bg-ink-faint' },
  ok: { text: 'Token in Ordnung', dot: 'bg-done' },
  failed: { text: 'Prüfung fehlgeschlagen', dot: 'bg-error' },
};

const DAY = 86_400_000;
const WARN_DAYS = 14;
const fmtDate = (d: Date) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** HIVE-141: expiry line; null when the token has no expiry. Warning from 14 days before, dot plus text. */
export function expiryInfo(iso: string | null, now = new Date()): { text: string; tone: 'neutral' | 'warn' | 'error' } | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  if (d.getTime() <= now.getTime()) return { text: `seit ${fmtDate(d)} abgelaufen`, tone: 'error' };
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((day(d) - day(now)) / DAY);
  if (days > WARN_DAYS) return { text: `läuft am ${fmtDate(d)} ab`, tone: 'neutral' };
  const same = d.toDateString() === now.toDateString();
  return { text: same ? 'läuft heute ab' : `läuft am ${fmtDate(d)} ab (noch ${days} ${days === 1 ? 'Tag' : 'Tage'})`, tone: 'warn' };
}

const errText =(e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

function AddForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = GithubAccountInputSchema.safeParse({ label, token });
    if (!parsed.success) return setError('Gib eine Bezeichnung und den Token ein');
    setBusy(true);
    setError(undefined);
    try {
      await githubApi.create(parsed.data);
      await qc.invalidateQueries({ queryKey: githubKeys.accounts });
      toast.success('Account hinzugefügt');
      onDone();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 rounded-md border border-line p-4" noValidate>
      <Field label="Bezeichnung" hint="So heißt der Account in den Projekteinstellungen.">
        <Input name="label" value={label} onChange={(e) => setLabel(e.target.value)} autoComplete="off" />
      </Field>
      <Field
        label="Token"
        hint="Fine-grained Token mit den Rechten Metadata (Lesen), Contents (Lesen) und Actions (Lesen und Schreiben). Er wird verschlüsselt gespeichert und nie wieder angezeigt."
        error={error}
      >
        <Input
          name="token"
          type="password"
          autoComplete="new-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="mono"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          Account hinzufügen
        </Button>
        <Button disabled={busy} onClick={onDone}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

function AccountRow({ account, projectNames }: { account: GithubAccount; projectNames: string[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<'check' | 'remove' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const [confirm, setConfirm] = useState(false);
  const status = STATUS[account.checkStatus];
  const expiry = expiryInfo(account.tokenExpiresAt);

  const check = async () => {
    setBusy('check');
    setResult(undefined);
    try {
      const r = await githubApi.check(account.id);
      setResult({ ok: r.ok, text: r.message });
      await qc.invalidateQueries({ queryKey: githubKeys.accounts });
    } catch (err) {
      setResult({ ok: false, text: errText(err) });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      await githubApi.remove(account.id);
      await qc.invalidateQueries({ queryKey: githubKeys.accounts });
      await qc.invalidateQueries({ queryKey: ['projects'] });
      toast.success('Account entfernt');
    } catch (err) {
      setResult({ ok: false, text: errText(err) });
      setBusy(null);
      setConfirm(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-ink">{account.label}</div>
          <div className="text-[13px] text-ink-muted">
            <span className="mono">{account.login}</span> · Token endet auf <span className="mono">…{account.tokenTail}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy === 'check'} disabled={busy !== null} onClick={() => void check()}>
            Token prüfen
          </Button>
          <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => setConfirm(true)}>
            Entfernen
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-muted">
        <span className="inline-flex items-center gap-[6px]">
          <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${status.dot}`} />
          {status.text}
        </span>
        <span>{projectNames.length === 1 ? '1 Projekt' : `${projectNames.length} Projekte`}</span>
      </div>
      {expiry && (
        <div
          className={`inline-flex items-center gap-[6px] text-[13px] ${
            expiry.tone === 'error' ? 'text-error' : expiry.tone === 'warn' ? 'text-accent-text' : 'text-ink-muted'
          }`}
        >
          {expiry.tone !== 'neutral' && (
            <span
              aria-hidden
              className={`inline-block h-2 w-2 rounded-full ${expiry.tone === 'error' ? 'bg-error' : 'bg-accent ring-2 ring-accent-soft'}`}
            />
          )}
          {expiry.text}
        </div>
      )}
      {result && (
        <p role="status" className={`m-0 text-[13px] ${result.ok ? 'text-done' : 'text-error'}`}>
          {result.text}
        </p>
      )}
      {confirm && (
        <div role="alertdialog" aria-label={`${account.label} entfernen`} className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3">
          <p className="m-0 text-[13px] text-wait">
            {projectNames.length > 0
              ? `Diesen Account nutzen ${projectNames.join(', ')}. Beim Entfernen verlieren sie Account, Repository und Basis-Branch.`
              : 'Der Token wird gelöscht. Kein Projekt nutzt diesen Account.'}
          </p>
          <div className="flex gap-2">
            <Button autoFocus disabled={busy === 'remove'} onClick={() => setConfirm(false)}>
              Abbrechen
            </Button>
            <Button variant="danger" loading={busy === 'remove'} onClick={() => void remove()}>
              Account entfernen
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** HIVE-139: server-wide GitHub accounts. The token field is never prefilled. */
export function GithubAccountsCard() {
  const accounts = useGithubAccounts();
  const projects = useProjects();
  const [adding, setAdding] = useState(false);
  const namesOf = (id: string) => (projects.data ?? []).filter((p) => p.githubAccountId === id).map((p) => p.name);

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-5" aria-labelledby="github-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="github-title" className="heading m-0 text-ink">
          GitHub-Accounts
        </h2>
        {!adding && accounts.data && accounts.data.length > 0 && (
          <Button size="sm" onClick={() => setAdding(true)}>
            Account hinzufügen
          </Button>
        )}
      </div>
      <p className="m-0 text-[13px] text-ink-muted">Projekte nutzen einen Account, um Dateien zu lesen und CI-Läufe zu sehen und zu starten.</p>
      {adding && <AddForm onDone={() => setAdding(false)} />}
      {accounts.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : accounts.isError ? (
        <ErrorState message={(accounts.error as Error).message} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.length === 0 ? (
        !adding && (
          <EmptyState
            icon={<span aria-hidden>🔑</span>}
            title="Noch kein Account"
            description="Füge einen GitHub-Account hinzu, damit Projekte Repositories nutzen können."
            action={<Button variant="primary" onClick={() => setAdding(true)}>Account hinzufügen</Button>}
          />
        )
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {accounts.data.map((a) => (
            <AccountRow key={a.id} account={a} projectNames={namesOf(a.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}
