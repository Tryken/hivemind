import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthorizeParams, ConsentInfo, OAuthGrant } from '@ab/shared';
import { api } from './client';

/** M9-A: consent for the MCP connector and the list of connected apps. */
export const oauthApi = {
  consent: (search: string) => api<ConsentInfo>(`/oauth/consent${search}`),
  decide: (params: AuthorizeParams, allow: boolean, projectIds: string[] | null) =>
    api<{ redirect: string }>('/oauth/consent', { method: 'POST', body: { params, allow, projectIds } }),
  grants: () => api<OAuthGrant[]>('/oauth/grants'),
  revoke: (id: string) => api<void>(`/oauth/grants/${id}`, { method: 'DELETE' }),
};

export const useGrants = () => useQuery({ queryKey: ['oauth-grants'], queryFn: oauthApi.grants });

export function useRevokeGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: oauthApi.revoke,
    onSuccess: (_r, id) => qc.setQueryData<OAuthGrant[]>(['oauth-grants'], (list = []) => list.filter((g) => g.id !== id)),
  });
}
