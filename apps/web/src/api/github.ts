import { useQuery } from '@tanstack/react-query';
import type {
  GithubAccount,
  GithubAccountInput,
  GithubAccountRemoved,
  GithubProjectLink,
  GithubProjectLinkResult,
  GithubRepoPage,
  GithubTokenCheck,
} from '@ab/shared';
import { api } from './client';

export const githubKeys = {
  accounts: ['github', 'accounts'] as const,
  repos: (accountId: string, q: string) => ['github', 'repos', accountId, q] as const,
  suggestion: (projectKey: string) => ['github', 'suggestion', projectKey] as const,
};

/** HIVE-139: admin-only endpoints; tokens only ever flow in (create), never back. */
export const githubApi = {
  accounts: () => api<GithubAccount[]>('/github/accounts'),
  create: (input: GithubAccountInput) => api<GithubAccount>('/github/accounts', { method: 'POST', body: input }),
  check: (id: string) => api<GithubTokenCheck>(`/github/accounts/${id}/check`, { method: 'POST' }),
  remove: (id: string) => api<GithubAccountRemoved>(`/github/accounts/${id}`, { method: 'DELETE' }),
  repos: (id: string, q: string) =>
    api<GithubRepoPage>(`/github/accounts/${id}/repos?perPage=50${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  suggestion: (projectKey: string) => api<{ suggestion: string | null }>(`/projects/${projectKey}/github/suggestion`),
  setLink: (projectKey: string, link: GithubProjectLink) =>
    api<GithubProjectLinkResult>(`/projects/${projectKey}/github`, { method: 'PUT', body: link }),
};

export const useGithubAccounts = () => useQuery({ queryKey: githubKeys.accounts, queryFn: githubApi.accounts });

export const useGithubRepos = (accountId: string | null, q: string) =>
  useQuery({
    queryKey: githubKeys.repos(accountId ?? '', q),
    queryFn: () => githubApi.repos(accountId!, q),
    enabled: !!accountId,
  });

export const useGithubSuggestion = (projectKey: string) =>
  useQuery({ queryKey: githubKeys.suggestion(projectKey), queryFn: () => githubApi.suggestion(projectKey) });
