import { useQuery } from '@tanstack/react-query';
import { HealthSchema, type Health } from '@ab/shared';

export async function fetchHealth(fetcher: typeof fetch = fetch): Promise<Health> {
  const res = await fetcher('/api/health');
  if (!res.ok) throw new Error(`health ${res.status}`);
  return HealthSchema.parse(await res.json());
}

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => fetchHealth(), retry: false });
