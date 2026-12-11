import { useQuery } from '@tanstack/react-query';
import type { DecisionsResult, DocDetail, DocSearchResult, DocsProjectDoc } from '@ab/shared';
import { api } from './client';

export const docsKeys = {
  doc: (project: string) => ['docs', project, 'doc'] as const,
  decisions: (project: string) => ['docs', project, 'decisions'] as const,
  search: (project: string, q: string) => ['docs', project, 'search', q] as const,
  detail: (project: string, id: string) => ['docs', project, 'node', id] as const,
};

const base = (project: string) => `/projects/${encodeURIComponent(project)}/docs`;

export const docsApi = {
  doc: (project: string) => api<DocsProjectDoc>(base(project)),
  decisions: (project: string) => api<DecisionsResult>(`${base(project)}/decisions`),
  search: (project: string, q: string) => api<DocSearchResult>(`${base(project)}/search?q=${encodeURIComponent(q)}`),
  detail: (project: string, id: string) => api<DocDetail>(`${base(project)}/nodes/${encodeURIComponent(id)}`),
};

export const useProjectDoc = (project: string) =>
  useQuery({ queryKey: docsKeys.doc(project), queryFn: () => docsApi.doc(project) });

export const useDecisions = (project: string) =>
  useQuery({ queryKey: docsKeys.decisions(project), queryFn: () => docsApi.decisions(project) });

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
