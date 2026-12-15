import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesignList, DesignTokens } from '@ab/shared';
import { api, ApiError } from './client';

export const designKeys = {
  list: (project: string) => ['design', project, 'list'] as const,
  tokens: (project: string) => ['design', project, 'tokens'] as const,
  draft: (project: string, path: string) => ['design', project, 'draft', path] as const,
};

const base = (project: string) => `/projects/${encodeURIComponent(project)}/design`;

const refQuery = (ref?: string | null) => (ref ? `?ref=${encodeURIComponent(ref)}` : '');

/** HIVE-133: `ref` = ticket branch whose draft is shown without a merge. */
export const useDesignList = (project: string, ref?: string | null) =>
  useQuery({
    queryKey: [...designKeys.list(project), ref ?? ''],
    queryFn: () => api<DesignList>(`${base(project)}${refQuery(ref)}`),
  });

export const useDesignSyncNow = (project: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ ok: boolean; error: string | null }>(`${base(project)}/sync`, { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: designKeys.list(project) }),
  });
};

export const useDesignTokens = (project: string, enabled: boolean) =>
  useQuery({ queryKey: designKeys.tokens(project), queryFn: () => api<DesignTokens>(`${base(project)}/tokens`), enabled });

export const useDraftHtml = (project: string, path: string | null, ref?: string | null) =>
  useQuery({
    queryKey: [...designKeys.draft(project, path ?? ''), ref ?? ''],
    queryFn: () =>
      api<{ html: string }>(`${base(project)}/draft?path=${encodeURIComponent(path!)}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`),
    enabled: path !== null,
  });

export const useUploadScreenshot = (project: string, draftId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api${base(project)}/${encodeURIComponent(draftId)}/screenshots`, {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) throw new ApiError(res.status, data.message ?? `Fehler ${res.status}`);
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: designKeys.list(project) }),
  });
};
