import { z } from 'zod';
import { ModelTierSchema } from './agents';

/** HIVE-207: server-wide agent library (API contracts). */
export const AgentRunLocationSchema = z.enum(['local', 'server']);
export type AgentRunLocation = z.infer<typeof AgentRunLocationSchema>;

/** Built-in roles that only ever run on the user's machine (they work in the repo). */
export const LOCAL_ONLY_BUILTIN_ROLES = ['developer', 'reviewer', 'designer'] as const;

const ModelRuleSchema = z.object({
  model: z.string().min(1),
  modelTiers: z
    .array(ModelTierSchema)
    .default([])
    .refine((l) => new Set(l.map((t) => t.minPoints)).size === l.length, 'Doppelte Schwellen'),
});

const PermissionsSchema = z.object({
  tools: z.array(z.string()).default([]),
  commands: z.array(z.string()).default([]),
  maxTurns: z.number().int().min(1).max(500).default(40),
  maxTokensPerTicket: z.number().int().min(0).default(0),
});

export const CreateLibraryAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  basePrompt: z.string().max(50000).default(''),
  modelRule: ModelRuleSchema,
  permissions: PermissionsSchema.default({}),
  runLocation: AgentRunLocationSchema.default('local'),
  slotReserve: z.number().int().min(0).max(50).default(0),
  slotMax: z.number().int().min(1).max(50).nullable().default(null),
});
export type CreateLibraryAgentInput = z.infer<typeof CreateLibraryAgentInputSchema>;

export const UpdateLibraryAgentInputSchema = CreateLibraryAgentInputSchema.partial();
export type UpdateLibraryAgentInput = z.infer<typeof UpdateLibraryAgentInputSchema>;

export const ResetAgentPromptInputSchema = z.object({ version: z.number().int().min(1) });
export type ResetAgentPromptInput = z.infer<typeof ResetAgentPromptInputSchema>;

/** HIVE-210: server-wide orchestrator prompt (extra rules); the tool list stays fixed in code. */
export const OrchestratorSettingsSchema = z.object({ prompt: z.string().max(50000) });
export type OrchestratorSettings = z.infer<typeof OrchestratorSettingsSchema>;

export const LinkProjectAgentInputSchema = z.object({ enabled: z.boolean().default(true) });
export type LinkProjectAgentInput = z.infer<typeof LinkProjectAgentInputSchema>;

export const LibraryAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  builtinRole: z.string().nullable(),
  basePrompt: z.string(),
  modelRule: ModelRuleSchema,
  permissions: PermissionsSchema,
  runLocation: AgentRunLocationSchema,
  slotReserve: z.number(),
  slotMax: z.number().nullable(),
  /** number of projects using the agent */
  projectCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LibraryAgent = z.infer<typeof LibraryAgentSchema>;

export const AgentPromptVersionSchema = z.object({
  id: z.string(),
  version: z.number(),
  prompt: z.string(),
  createdAt: z.string(),
});
export type AgentPromptVersion = z.infer<typeof AgentPromptVersionSchema>;

/** HIVE-213: extra prompt of an agent for one board column of a project it is linked to. */
export const AgentColumnPromptSchema = z.object({
  columnId: z.string(),
  columnName: z.string(),
  projectKey: z.string(),
  prompt: z.string(),
});
export type AgentColumnPrompt = z.infer<typeof AgentColumnPromptSchema>;
export const UpdateAgentColumnPromptInputSchema = z.object({ prompt: z.string().max(50000) });

/** HIVE-215: setup chat with the orchestrator; a change is only a proposal until the user confirms it. */
export const SetupProposalSchema = z.object({
  id: z.string(),
  /** the version number the proposal would create */
  version: z.number(),
  patch: UpdateLibraryAgentInputSchema,
  status: z.enum(['open', 'applied', 'discarded']),
});
export type SetupProposal = z.infer<typeof SetupProposalSchema>;

export const SetupMessageSchema = z.object({
  id: z.string(),
  author: z.enum(['user', 'orchestrator']),
  body: z.string(),
  createdAt: z.string(),
  proposal: SetupProposalSchema.nullable(),
});
export type SetupMessage = z.infer<typeof SetupMessageSchema>;

export const SetupChatStateSchema = z.object({ messages: z.array(SetupMessageSchema), busy: z.boolean() });
export type SetupChatState = z.infer<typeof SetupChatStateSchema>;

export const SendSetupMessageInputSchema = z.object({ body: z.string().trim().min(1).max(10000) });

/** HIVE-214: an agent works in some columns of a project, each with its own column prompt. */
export const COLUMN_PROMPT_MAX = 4000;
export const AgentColumnSchema = z.object({
  columnId: z.string(),
  prompt: z.string().max(COLUMN_PROMPT_MAX).default(''),
});
export type AgentColumn = z.infer<typeof AgentColumnSchema>;
export const SetAgentColumnsInputSchema = z.object({
  columns: z
    .array(AgentColumnSchema)
    .refine((l) => new Set(l.map((c) => c.columnId)).size === l.length, 'Doppelte Spalte'),
});
export type SetAgentColumnsInput = z.infer<typeof SetAgentColumnsInputSchema>;

/** An agent as used in one project: the shared definition plus the project link. */
export const ProjectAgentSchema = z.object({
  linkId: z.string(),
  enabled: z.boolean(),
  agent: LibraryAgentSchema,
  columns: z.array(AgentColumnSchema).default([]),
});
export type ProjectAgent = z.infer<typeof ProjectAgentSchema>;
