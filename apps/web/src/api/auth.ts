import { useQuery } from '@tanstack/react-query';
import type { AuthStatus, LoginResponse, MeResponse, TotpSetupResponse } from '@ab/shared';
import { api } from './client';

export const authApi = {
  status: () => api<AuthStatus>('/auth/status'),
  me: () => api<MeResponse>('/auth/me'),
  setup: (username: string, password: string) =>
    api<LoginResponse>('/auth/setup', { method: 'POST', body: { username, password } }),
  login: (username: string, password: string) =>
    api<LoginResponse>('/auth/login', { method: 'POST', body: { username, password } }),
  verify: (code: string) => api<void>('/auth/totp/verify', { method: 'POST', body: { code } }),
  startTotp: () => api<TotpSetupResponse>('/auth/totp/setup', { method: 'POST' }),
  enableTotp: (code: string) => api<void>('/auth/totp/enable', { method: 'POST', body: { code } }),
  logout: () => api<void>('/auth/logout', { method: 'POST' }),
};

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: authApi.me, retry: false, staleTime: 60_000 });
/** Convenience only (hides admin UI); the server AdminGuard is the security boundary. */
export const useIsAdmin = () => useMe().data?.role === 'admin';
export const useAuthStatus = (enabled: boolean) =>
  useQuery({ queryKey: ['auth-status'], queryFn: authApi.status, enabled, retry: false });
