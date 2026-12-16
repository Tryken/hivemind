import { z } from 'zod';

/**
 * HIVE-184: Epics group tickets of one project. A ticket carries an optional `epicId`
 * (see `TicketSchema`); tickets without it (old data) stay valid and belong to no epic.
 */
export const EpicNameSchema = z
  .string()
  .trim()
  .min(1, 'Gib einen Epic-Namen ein')
  .max(80, 'Der Name darf höchstens 80 Zeichen haben');

export const EpicSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: EpicNameSchema,
  createdAt: z.string(),
});
export type Epic = z.infer<typeof EpicSchema>;

/** Progress of one epic: done/total tickets and story points (unestimated tickets count 0 points). */
export const EpicProgressSchema = z.object({
  doneTickets: z.number().int().min(0),
  totalTickets: z.number().int().min(0),
  donePoints: z.number().min(0),
  totalPoints: z.number().min(0),
});
export type EpicProgress = z.infer<typeof EpicProgressSchema>;

export const EpicWithProgressSchema = EpicSchema.extend({ progress: EpicProgressSchema });
export type EpicWithProgress = z.infer<typeof EpicWithProgressSchema>;

// ---------- connector contracts (MCP tool inputs, project is implied) ----------
export const CreateEpicInputSchema = z.object({ name: EpicNameSchema });
export const RenameEpicInputSchema = z.object({ epic: z.string().min(1).max(100), name: EpicNameSchema });
/** Assign a ticket (key) to an epic (id or name). */
export const AssignTicketEpicInputSchema = z.object({ ticket: z.string().min(1).max(40), epic: z.string().min(1).max(100) });
/** Remove the epic assignment of a ticket. */
export const RemoveTicketEpicInputSchema = z.object({ ticket: z.string().min(1).max(40) });
export const ListEpicsInputSchema = z.object({});
export type CreateEpicInput = z.infer<typeof CreateEpicInputSchema>;
export type RenameEpicInput = z.infer<typeof RenameEpicInputSchema>;
export type AssignTicketEpicInput = z.infer<typeof AssignTicketEpicInputSchema>;
export type RemoveTicketEpicInput = z.infer<typeof RemoveTicketEpicInputSchema>;

export const EPIC_OPS = {
  create_epic: CreateEpicInputSchema,
  rename_epic: RenameEpicInputSchema,
  assign_ticket_epic: AssignTicketEpicInputSchema,
  remove_ticket_epic: RemoveTicketEpicInputSchema,
  list_epics: ListEpicsInputSchema,
} as const;
export type EpicOp = keyof typeof EPIC_OPS;

/** Progress from the tickets of one epic; `done` tells whether a ticket is finished. */
export const epicProgress = (tickets: { storyPoints: number | null; done: boolean }[]): EpicProgress =>
  tickets.reduce<EpicProgress>(
    (p, t) => ({
      doneTickets: p.doneTickets + (t.done ? 1 : 0),
      totalTickets: p.totalTickets + 1,
      donePoints: p.donePoints + (t.done ? (t.storyPoints ?? 0) : 0),
      totalPoints: p.totalPoints + (t.storyPoints ?? 0),
    }),
    { doneTickets: 0, totalTickets: 0, donePoints: 0, totalPoints: 0 },
  );
