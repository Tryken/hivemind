import type { ReactNode } from 'react';
import { useIsAdmin } from '../api/auth';

/** Renders children for admins only. Comfort, not security: the server enforces the role. */
export function AdminOnly({ children }: { children: ReactNode }) {
  return useIsAdmin() ? <>{children}</> : null;
}
