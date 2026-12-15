import { z } from 'zod';

/** HIVE-135: GitHub integration contracts. Response schemas never carry a token field. */

export const GITHUB_CHECK_STATUSES = ['unchecked', 'ok', 'failed'] as const;
export const GithubCheckStatusSchema = z.enum(GITHUB_CHECK_STATUSES);
export type GithubCheckStatus = z.infer<typeof GithubCheckStatusSchema>;

/** Account as returned to clients: only the last 4 token characters. */
export const GithubAccountSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  login: z.string(),
  tokenTail: z.string().length(4),
  checkStatus: GithubCheckStatusSchema,
  checkedAt: z.string().nullable(),
});
export type GithubAccount = z.infer<typeof GithubAccountSchema>;

/** Input when creating an account (token only ever flows in). */
export const GithubAccountInputSchema = z.object({
  label: z.string().trim().min(1).max(80),
  token: z.string().trim().min(4).max(500),
});
export type GithubAccountInput = z.infer<typeof GithubAccountInputSchema>;

/** HIVE-136: result of "Token prüfen" */
export const GithubTokenCheckSchema = z.object({
  ok: z.boolean(),
  login: z.string(),
  repoCount: z.number().int(),
  missing: z.array(z.string()),
  message: z.string(),
  account: GithubAccountSchema,
});
export type GithubTokenCheck = z.infer<typeof GithubTokenCheckSchema>;

/** HIVE-136: result of removing an account */
export const GithubAccountRemovedSchema = z.object({ detachedProjects: z.number().int() });
export type GithubAccountRemoved = z.infer<typeof GithubAccountRemovedSchema>;

const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Project assignment: which account/repo/base branch a project uses. */
export const GithubProjectLinkSchema = z.object({
  githubAccountId: z.string().uuid().nullable(),
  githubRepo: z.string().regex(repoPattern, 'owner/repo').nullable(),
  githubBaseBranch: z.string().trim().min(1).max(200).nullable(),
});
export type GithubProjectLink = z.infer<typeof GithubProjectLinkSchema>;

/** MCP tool `ci_status` */
export const CiStatusInputSchema = z.object({
  ref: z.string().trim().min(1).max(200).optional(),
});
export type CiStatusInput = z.infer<typeof CiStatusInputSchema>;

export const CiRunSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  url: z.string(),
});
export const CiStatusOutputSchema = z.object({
  ref: z.string(),
  state: z.enum(['pending', 'success', 'failure', 'none']),
  runs: z.array(CiRunSchema),
});
export type CiStatusOutput = z.infer<typeof CiStatusOutputSchema>;

/** MCP tool `run_workflow` */
export const RunWorkflowInputSchema = z.object({
  workflow: z.string().trim().min(1).max(200),
  ref: z.string().trim().min(1).max(200).optional(),
  inputs: z.record(z.string()).optional(),
});
export type RunWorkflowInput = z.infer<typeof RunWorkflowInputSchema>;

export const RunWorkflowOutputSchema = z.object({
  dispatched: z.boolean(),
  workflow: z.string(),
  ref: z.string(),
});
export type RunWorkflowOutput = z.infer<typeof RunWorkflowOutputSchema>;
