import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DecisionsResult, DocDetail, DocsRebuildState, DocSearchResult, DocsProjectDoc, TicketDocsResult, TocResult } from '@ab/shared';
import { api } from './client';

export const docsKeys = {
  doc: (project: string) => ['docs', project, 'doc'] as const,
  decisions: (project: string) => ['docs', project, 'decisions'] as const,
  tickets: (project: string) => ['docs', project, 'tickets'] as const,
  rebuild: (project: string) => ['docs', project, 'rebuild'] as const,
  search: (project: string, q: string) => ['docs', project, 'search', q] as const,
  detail: (project: string, id: string) => ['docs', project, 'node', id] as const,
};

const base = (project: string) => `/projects/${encodeURIComponent(project)}/docs`;

export const docsApi = {
  doc: (project: string) => api<DocsProjectDoc>(base(project)),
  decisions: (project: string) => api<DecisionsResult>(`${base(project)}/decisions`),
  tickets: (project: string) => api<TicketDocsResult>(`${base(project)}/tickets`),
  rebuildState: (project: string) => api<RebuildState>(`${base(project)}/rebuild`),
  rebuild: (project: string) => api<RebuildState>(`${base(project)}/rebuild`, { method: 'POST' }),
  search: (project: string, q: string) => api<DocSearchResult>(`${base(project)}/search?q=${encodeURIComponent(q)}`),
  detail: (project: string, id: string) => api<DocDetail>(`${base(project)}/nodes/${encodeURIComponent(id)}`),
};

export const useProjectDoc = (project: string) =>
  useQuery({ queryKey: docsKeys.doc(project), queryFn: () => docsApi.doc(project) });

export const useToc = (project: string) =>
  useQuery({ queryKey: ['docs', project, 'toc'] as const, queryFn: () => api<TocResult>(`${base(project)}/toc?depth=4`) });

export const useDecisions = (project: string) =>
  useQuery({ queryKey: docsKeys.decisions(project), queryFn: () => docsApi.decisions(project) });

export const useTicketDocs = (project: string) =>
  useQuery({ queryKey: docsKeys.tickets(project), queryFn: () => docsApi.tickets(project) });

export type RebuildState = DocsRebuildState;

/** Progress of the docs rebuild; polls while it runs. */
export const useRebuildState = (project: string) =>
  useQuery({
    queryKey: docsKeys.rebuild(project),
    queryFn: () => docsApi.rebuildState(project),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1500 : false),
  });

export const useStartRebuild = (project: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => docsApi.rebuild(project),
    onSuccess: (s) => {
      qc.setQueryData(docsKeys.rebuild(project), s);
      void qc.invalidateQueries({ queryKey: docsKeys.tickets(project) });
    },
  });
};

/** Runs only for a non-empty query. The server answers `stub: true` until the graph search exists (F-21). */
export const useDocSearch = (project: string, query: string) => {
  const q = query.trim();
  return useQuery({ queryKey: docsKeys.search(project, q), queryFn: () => docsApi.search(project, q), enabled: q.length > 0 });
};

export const useDocDetail = (project: string, id: string | null) =>
  useQuery({
    queryKey: docsKeys.detail(project, id ?? ''),
    queryFn: () => docsApi.detail(project, id!),
    enabled: id !== null,
  });
