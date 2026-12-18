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
  /** HIVE-141: ISO date when the token expires; null when GitHub reported none */
  tokenExpiresAt: z.string().nullable(),
});
export type GithubAccount= z.infer<typeof GithubAccountSchema>;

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

/** HIVE-137: repository of an account */
export const GithubRepoSchema = z.object({ fullName: z.string(), defaultBranch: z.string() });
export type GithubRepo = z.infer<typeof GithubRepoSchema>;

export const GithubRepoQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  perPage: z.coerce.number().int().min(1).max(100).catch(30),
});
export type GithubRepoQuery = z.infer<typeof GithubRepoQuerySchema>;

export const GithubRepoPageSchema = z.object({
  items: z.array(GithubRepoSchema),
  page: z.number().int(),
  perPage: z.number().int(),
  total: z.number().int(),
  hasMore: z.boolean(),
});
export type GithubRepoPage = z.infer<typeof GithubRepoPageSchema>;

/** HIVE-137: answer of setting the project link; `hint` set when the project's repo URL differs */
export const GithubProjectLinkResultSchema = GithubProjectLinkSchema.extend({
  hint: z.string().nullable(),
  suggestion: z.string().nullable(),
});
export type GithubProjectLinkResult = z.infer<typeof GithubProjectLinkResultSchema>;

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

/** HIVE-132: CI display in the board (card icon, "Builds" section) */
export const TICKET_CI_STATES = ['running', 'success', 'failure', 'none'] as const;
export const TicketCiStateSchema = z.enum(TICKET_CI_STATES);
export type TicketCiState = z.infer<typeof TicketCiStateSchema>;

export const TicketCiRunSchema = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  at: z.string().nullable(),
  url: z.string().nullable(),
  durationSec: z.number().int().nullable(),
  failedStep: z.string().nullable(),
});
export type TicketCiRun = z.infer<typeof TicketCiRunSchema>;

/** `linked=false`: project has no GitHub link. `error` set when GitHub could not be read (runs = last known). */
export const TicketCiSchema = z.object({
  linked: z.boolean(),
  branch: z.string().nullable(),
  state: TicketCiStateSchema,
  checkedAt: z.string().nullable(),
  runs: z.array(TicketCiRunSchema),
  error: z.string().nullable(),
});
export type TicketCi = z.infer<typeof TicketCiSchema>;

/** HIVE-195: block "Code" of the ticket detail: branch, GitHub links, commits and changed files against the base branch. */
export const TicketCodeLinksSchema = z.object({ branch: z.string(), compare: z.string(), commits: z.string() });
export type TicketCodeLinks = z.infer<typeof TicketCodeLinksSchema>;

export const TICKET_CODE_FILE_STATUS = ['new', 'changed', 'deleted'] as const;
export const TicketCodeFileSchema = z.object({
  filename: z.string(),
  status: z.enum(TICKET_CODE_FILE_STATUS),
  additions: z.number().int(),
  deletions: z.number().int(),
  url: z.string(),
});
export type TicketCodeFile = z.infer<typeof TicketCodeFileSchema>;

/**
 * `links` is null without GitHub link or branch. `state`: ok = compare read, gone = branch deleted or merged
 * (404), error = GitHub not readable (only branch name and links are shown).
 */
export const TicketCodeSchema = z.object({
  linked: z.boolean(),
  branch: z.string().nullable(),
  base: z.string(),
  links: TicketCodeLinksSchema.nullable(),
  state: z.enum(['ok', 'gone', 'error']),
  error: z.string().nullable(),
  ahead: z.number().int().nullable(),
  lastCommitAt: z.string().nullable(),
  lastCommitMessage: z.string().nullable(),
  additions: z.number().int(),
  deletions: z.number().int(),
  files: z.array(TicketCodeFileSchema),
  /** GitHub lists at most 300 files */
  truncated: z.boolean(),
});
export type TicketCode = z.infer<typeof TicketCodeSchema>;

/** Per ticket key: the small card icon */
export const ProjectCiSchema = z.object({
  linked: z.boolean(),
  tickets: z.record(z.object({ state: TicketCiStateSchema, checkedAt: z.string().nullable() })),
});
export type ProjectCi = z.infer<typeof ProjectCiSchema>;

export const TICKET_CI_WORKFLOWS = ['CI', 'Update screenshots'] as const;
export const TicketCiRunInputSchema = z.object({ workflow: z.enum(TICKET_CI_WORKFLOWS) });
export type TicketCiRunInput = z.infer<typeof TicketCiRunInputSchema>;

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
