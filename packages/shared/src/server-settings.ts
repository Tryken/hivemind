import { z } from 'zod';

/** F-16/P-09: where orchestrator and consultant of a project run. Developers always run locally. */
export const RunLocationSchema = z.enum(['local', 'server']);
export type RunLocation = z.infer<typeof RunLocationSchema>;

/** Output of `claude setup-token`. Write-only: the API never returns it. */
export const SetClaudeTokenInputSchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, 'Token ist zu kurz')
    .max(500, 'Token ist zu lang')
    .regex(/^\S+$/, 'Token darf keine Leerzeichen enthalten'),
});
export type SetClaudeTokenInput = z.infer<typeof SetClaudeTokenInputSchema>;

/** What the API tells about the stored token: present yes/no and when, never the value. */
export const ClaudeTokenStatusSchema = z.object({
  present: z.boolean(),
  updatedAt: z.string().nullable(),
});
export type ClaudeTokenStatus = z.infer<typeof ClaudeTokenStatusSchema>;
