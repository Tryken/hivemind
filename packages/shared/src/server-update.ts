import { z } from 'zod';

/** Server update via Portainer webhook: is it configured, and which version runs right now. */
export const ServerUpdateInfoSchema = z.object({
  configured: z.boolean(),
  version: z.string(),
});
export type ServerUpdateInfo = z.infer<typeof ServerUpdateInfoSchema>;

/** 202 answer of POST /api/server/update. `restarting`: the connection broke after sending (usual on redeploy). */
export const ServerUpdateAcceptedSchema = z.object({
  accepted: z.literal(true),
  restarting: z.boolean(),
  version: z.string(),
});
export type ServerUpdateAccepted = z.infer<typeof ServerUpdateAcceptedSchema>;
