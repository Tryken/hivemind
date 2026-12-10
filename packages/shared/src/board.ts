import { z } from 'zod';
import { AgentRoleSchema, StoryPointsSchema } from './tickets';

const iso = z.string();

/** F-01 */
export const ProjectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Kürzel: 2 bis 10 Zeichen, Buchstaben und Ziffern, beginnt mit Buchstabe');
export const ProjectSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  paused: z.boolean(),
  createdAt: iso,
});
export type Project = z.infer<typeof ProjectSchema>;
export const CreateProjectInputSchema = z.object({ name: z.string().trim().min(1).max(80), key: ProjectKeySchema });
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

/** F-03 */
export const ColumnSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  position: z.number().int(),
  triggerRole: AgentRoleSchema.nullable(),
});
export type Column = z.infer<typeof ColumnSchema>;
export const CreateColumnInputSchema = z.object({ name: z.string().trim().min(1).max(40) });
export const UpdateColumnInputSchema = z
  .object({ name: z.string().trim().min(1).max(40), position: z.number().int().min(0) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nichts zu ändern');
export type CreateColumnInput = z.infer<typeof CreateColumnInputSchema>;
export type UpdateColumnInput = z.infer<typeof UpdateColumnInputSchema>;

/** Default board for a new project; the first and third columns start agents. */
export const DEFAULT_COLUMNS: { name: string; triggerRole: z.infer<typeof AgentRoleSchema> | null }[] = [
  { name: 'Neu', triggerRole: 'consultant' },
  { name: 'Rückfrage', triggerRole: null },
  { name: 'Bereit', triggerRole: 'developer' },
  { name: 'In Arbeit', triggerRole: null },
  { name: 'Bereit zum Testen', triggerRole: null },
  { name: 'Fertig', triggerRole: null },
];

/** F-04 */
export const PrioritySchema = z.number().int().min(1).max(4); // 1 dringend … 4 niedrig
export const TicketSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(), // e.g. COZY-12
  number: z.number().int(),
  columnId: z.string(),
  position: z.number().int(),
  title: z.string(),
  description: z.string(),
  priority: PrioritySchema,
  storyPoints: StoryPointsSchema.nullable(),
  assignedRole: AgentRoleSchema.nullable(),
  commentCount: z.number().int(),
  createdAt: iso,
  updatedAt: iso,
});
export type Ticket = z.infer<typeof TicketSchema>;

export const CreateTicketInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50_000).default(''),
  columnId: z.string().uuid().optional(),
  priority: PrioritySchema.default(2),
  storyPoints: StoryPointsSchema.nullable().default(null),
});
export type CreateTicketInput = z.input<typeof CreateTicketInputSchema>;

export const UpdateTicketInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(50_000),
    priority: PrioritySchema,
    storyPoints: StoryPointsSchema.nullable(),
    assignedRole: AgentRoleSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nichts zu ändern');
export type UpdateTicketInput = z.infer<typeof UpdateTicketInputSchema>;

export const MoveTicketInputSchema = z.object({ columnId: z.string().uuid(), position: z.number().int().min(0) });
export type MoveTicketInput = z.infer<typeof MoveTicketInputSchema>;

export const CommentSchema = z.object({
  id: z.string(),
  ticketId: z.string(),
  authorRole: AgentRoleSchema,
  authorName: z.string(),
  body: z.string(),
  createdAt: iso,
});
export type Comment = z.infer<typeof CommentSchema>;
export const CreateCommentInputSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export type CreateCommentInput = z.infer<typeof CreateCommentInputSchema>;

export const BoardSchema = z.object({
  project: ProjectSchema,
  columns: z.array(ColumnSchema),
  tickets: z.array(TicketSchema),
});
export type Board = z.infer<typeof BoardSchema>;
export const TicketDetailSchema = z.object({ ticket: TicketSchema, comments: z.array(CommentSchema) });
export type TicketDetail = z.infer<typeof TicketDetailSchema>;

/** Live events pushed to browsers (WS `event` messages). Payloads are full objects so caches can be patched. */
export type BoardEvent =
  | { name: 'project.upserted'; data: Project }
  | { name: 'column.upserted'; data: Column }
  | { name: 'column.deleted'; data: { id: string; projectId: string } }
  | { name: 'ticket.upserted'; data: Ticket }
  | { name: 'ticket.deleted'; data: { id: string; projectId: string } }
  | {
      name: 'tickets.reordered';
      data: { projectId: string; positions: { id: string; columnId: string; position: number }[] };
    }
  | { name: 'comment.created'; data: Comment & { projectId: string } };

export const ticketKey = (projectKey: string, n: number): string => `${projectKey}-${n}`;
export function parseTicketKey(key: string): { projectKey: string; number: number } | null {
  const m = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/.exec(key);
  return m ? { projectKey: m[1]!, number: Number(m[2]) } : null;
}
