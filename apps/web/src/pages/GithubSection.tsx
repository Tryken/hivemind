import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ProjectSettings } from '@ab/shared';
import { ApiError } from '../api/client';
import { keys } from '../api/board';
import { githubApi, useGithubAccounts, useGithubRepos, useGithubSuggestion } from '../api/github';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { toast } from '../ui/toast';
import type { SectionGuard } from './ProjectSettingsPage';

/** HIVE-139: step 1 account (or none), step 2 searchable repository, then the base branch. */
export function GithubSection({ settings, guard }: { settings: ProjectSettings; guard: SectionGuard }) {
  const qc = useQueryClient();
  const accounts = useGithubAccounts();
  const suggestion = useGithubSuggestion(settings.key);
  const [accountId, setAccountId] = useState(settings.githubAccountId ?? '');
  const [repo, setRepo] = useState(settings.githubRepo ?? '');
  const [branch, setBranch] = useState(settings.githubBaseBranch ?? '');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const repos = useGithubRepos(accountId || null, search);

  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  const dirty = (a: string, r: string, b: string) =>
    guard.setDirty(a !== (settings.githubAccountId ?? '') || r !== (settings.githubRepo ?? '') || b !== (settings.githubBaseBranch ?? ''));

  const pickAccount = (id: string) => {
    setAccountId(id);
    setRepo('');
    setBranch('');
    setQuery('');
    dirty(id, '', '');
  };
  const pickRepo = (full: string, def: string) => {
    setRepo(full);
    setBranch(def);
    dirty(accountId, full, def);
  };

  const save = async (): Promise<boolean> => {
    if (accountId && (!repo || !branch.trim())) {
      setError('Wähle ein Repository und gib den Basis-Branch an');
      return false;
    }
    setBusy(true);
    setError(undefined);
    try {
      await githubApi.setLink(settings.key, {
        githubAccountId: accountId || null,
        githubRepo: accountId ? repo : null,
        githubBaseBranch: accountId ? branch.trim() : null,
      });
      await qc.invalidateQueries({ queryKey: keys.settings(settings.key) });
      await qc.invalidateQueries({ queryKey: keys.projects });
      guard.setDirty(false);
      toast.success('Einstellungen gespeichert');
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Server nicht erreichbar');
      return false;
    } finally {
      setBusy(false);
    }
  };
  guard.saveRef.current = save;

  const reset = () => {
    setAccountId(settings.githubAccountId ?? '');
    setRepo(settings.githubRepo ?? '');
    setBranch(settings.githubBaseBranch ?? '');
    setQuery('');
    setError(undefined);
    guard.setDirty(false);
  };

  const mismatch =
    repo && suggestion.data?.suggestion && suggestion.data.suggestion.toLowerCase() !== repo.toLowerCase()
      ? `Die Repo-URL des Projekts verweist auf ${suggestion.data.suggestion}, du hast ${repo} gewählt.`
      : null;

  if (accounts.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  if (accounts.isError) return <ErrorState message={(accounts.error as Error).message} onRetry={() => void accounts.refetch()} />;
  if (accounts.data.length === 0)
    return (
      <EmptyState
        icon={<span aria-hidden>🔑</span>}
        title="Noch kein GitHub-Account"
        description="Lege in den Server-Einstellungen einen Account an, dann kannst du ihn hier zuordnen."
      />
    );

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save();
      }}
      className="flex flex-col gap-5"
      noValidate
    >
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-1 text-[13px] font-medium">1. GitHub-Account für dieses Projekt</legend>
        <label className="flex items-start gap-[10px]">
          <input type="radio" name="account" checked={accountId === ''} onChange={() => pickAccount('')} className="mt-1 accent-accent" />
          <span className="flex flex-col">
            <b className="text-[14px]">Kein Account</b>
            <span className="text-[12px] text-ink-muted">Branches, CI-Status und Releases sind für dieses Projekt aus.</span>
          </span>
        </label>
        {accounts.data.map((a) => (
          <label key={a.id} className="flex items-start gap-[10px]">
            <input type="radio" name="account" checked={accountId === a.id} onChange={() => pickAccount(a.id)} className="mt-1 accent-accent" />
            <span className="flex flex-col">
              <b className="text-[14px]">Account von {a.login} (privat)</b>
              <span className="text-[12px] text-ink-muted">
                Der Agent pusht Branches und startet CI mit diesem Zugang. Er sieht nur Repos, auf die {a.login} Zugriff hat.
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {accountId && (
        <div className="flex flex-col gap-3">
          <Field label="2. Repository" hint={repo ? `Gewählt: ${repo}` : 'Suche nach owner/name und wähle ein Repository.'}>
            <Input name="repoSearch" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="owner/name suchen" autoComplete="off" className="mono" />
          </Field>
          {repos.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : repos.isError ? (
            <ErrorState message={(repos.error as Error).message} onRetry={() => void repos.refetch()} />
          ) : repos.data.items.length === 0 ? (
            <p className="m-0 text-[13px] text-ink-muted">Keine Treffer. Prüfe die Schreibweise oder die Rechte des Tokens.</p>
          ) : (
            <ul role="listbox" aria-label="Repositories" className="m-0 flex max-h-60 list-none flex-col overflow-auto rounded-md border border-line p-0">
              {repos.data.items.map((r) => (
                <li key={r.fullName} role="option" aria-selected={r.fullName === repo}>
                  <button
                    type="button"
                    onClick={() => pickRepo(r.fullName, r.defaultBranch)}
                    className={`mono flex w-full items-center justify-between gap-2 border-0 px-3 py-2 text-left text-[13px] text-ink hover:bg-surface-hover ${r.fullName === repo ? 'bg-accent-soft' : 'bg-transparent'}`}
                  >
                    <span className="min-w-0 truncate">{r.fullName}</span>
                    <span className="text-ink-muted">{r.defaultBranch}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {repos.data?.hasMore && <p className="m-0 text-[12px] text-ink-muted">Weitere Treffer vorhanden. Verfeinere die Suche.</p>}
          <Field label="Basis-Branch" hint="Branch, von dem Agenten abzweigen.">
            <Input
              name="baseBranch"
              value={branch}
              onChange={(e) => {
                setBranch(e.target.value);
                dirty(accountId, repo, e.target.value);
              }}
              className="mono"
            />
          </Field>
          {mismatch && (
            <p role="status" className="m-0 rounded-md border border-line bg-surface px-3 py-2 text-[13px] text-wait">
              {mismatch}
            </p>
          )}
        </div>
      )}

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 border-t border-line bg-surface px-1 py-3" role="group" aria-label="Änderungen dieses Abschnitts">
        <Button type="submit" variant="primary" loading={busy}>
          Speichern
        </Button>
        <Button disabled={!guard.dirty || busy} onClick={reset}>
          Verwerfen
        </Button>
        {guard.dirty && (
          <span role="status" className="text-[13px] text-ink-muted">
            Ungespeicherte Änderungen
          </span>
        )}
        {error && (
          <span role="alert" className="text-[12px] text-error">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}
