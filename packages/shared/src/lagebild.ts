import { z } from 'zod';

/** HIVE-236a: Auffangnetz – nicht fertige Tickets ohne Bewegung seit so vielen Stunden. */
export const LAGEBILD_STALE_HOURS = 24;
export const COLUMN_PAGE_SIZE_DEFAULT = 20;
export const COLUMN_PAGE_SIZE_MAX = 50;
/** Maximale Länge einer Zeile im Lagebild. */
export const LAGEBILD_LINE_MAX = 160;
export const IMAGE_MAX_EDGE_PX = 1024;
export const IMAGE_MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const IMAGE_MAX_OUTPUT_BYTES = 1024 * 1024;

const line = z.string().max(LAGEBILD_LINE_MAX);

export const LagebildEntrySchema = z.object({
  ticketKey: z.string().min(1),
  column: z.string().min(1),
  line,
});
export type LagebildEntry = z.infer<typeof LagebildEntrySchema>;

export const LagebildSchema = z.object({
  /** Rahmen: Projekt und Zeitpunkt der Momentaufnahme. */
  frame: z.object({
    projectId: z.string().min(1),
    generatedAt: z.string(),
    staleAfterHours: z.number().int().positive().default(LAGEBILD_STALE_HOURS),
  }),
  /** Abweichungen: Tickets, die vom Normalverlauf abweichen (blockiert, wartend, …). */
  deviations: z.array(LagebildEntrySchema),
  /** Auffangnetz: nicht fertig und seit 24 h ohne Bewegung. */
  safetyNet: z.array(LagebildEntrySchema),
  counts: z.object({
    done: z.number().int().min(0),
    backlog: z.number().int().min(0),
  }),
});
export type Lagebild = z.infer<typeof LagebildSchema>;

/** HIVE-236b: Schwellwerte (Annahmen, bewusst zentral). */
export const SITUATION_STEP_INACTIVE_MINUTES = 20;
export const SITUATION_MANY_RETURNS = 3;
/** Ein Ticket in Agenten-Spalte darf so lange ohne Lauf sein (Übergangsphase nach dem Verschieben). */
export const SITUATION_NO_RUN_GRACE_MINUTES = 15;

export const SITUATION_DEVIATIONS = [
  'agent_column_without_run',
  'open_question',
  'open_approval',
  'failed_run',
  'step_stalled',
  'many_returns',
  'no_movement',
] as const;
export const SituationDeviationSchema = z.enum(SITUATION_DEVIATIONS);
export type SituationDeviation = z.infer<typeof SituationDeviationSchema>;

export const SituationStateSchema = z.enum(['running', 'queued', 'blocked', 'parked', 'idle']);
export type SituationState = z.infer<typeof SituationStateSchema>;

export const SituationRowSchema = z.object({
  key: z.string().min(1),
  column: z.string().min(1),
  state: SituationStateSchema,
  deviations: z.array(SituationDeviationSchema),
  /** Eine Zeile, höchstens 160 Zeichen: Key, Kurztitel, Spalte, Zustand, Abweichungen. */
  line,
});
export type SituationRow = z.infer<typeof SituationRowSchema>;

export const SituationSchema = z.object({
  generatedAt: z.string(),
  /** Rahmen */
  frame: z.object({
    pause: z.object({ paused: z.boolean(), reason: z.string().nullable(), until: z.string().nullable() }),
    machines: z.array(z.object({ name: z.string(), online: z.boolean(), version: z.string().nullable() })),
    versions: z.object({ server: z.string(), latest: z.string().nullable(), updateAvailable: z.boolean() }),
    ci: z.array(z.object({ project: z.string(), branch: z.string(), state: z.enum(['green', 'red', 'running', 'unknown']) })),
    budgets: z.object({
      fiveHourPercent: z.number().nullable(),
      weekPercent: z.number().nullable(),
      weeklyBudgetPercent: z.number().nullable(),
      dayUsedPercent: z.number().nullable(),
      dayAllowancePercent: z.number().nullable(),
    }),
    runs: z.object({ running: z.number().int(), queued: z.number().int() }),
  }),
  /** Jedes Ticket außerhalb von „Fertig“ und „Backlog“. */
  tickets: z.array(SituationRowSchema),
  /** Zahl der Tickets mit mindestens einer Abweichung (alle stehen vollständig in `tickets`). */
  deviationCount: z.number().int().min(0),
  counts: z.object({ done: z.number().int().min(0), backlog: z.number().int().min(0) }),
});
export type Situation = z.infer<typeof SituationSchema>;

export const ColumnPageQuerySchema =z.object({
  columnId: z.string().min(1),
  /** Seite ab 1; alternativ Cursor. */
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(COLUMN_PAGE_SIZE_MAX).default(COLUMN_PAGE_SIZE_DEFAULT),
  cursor: z.string().min(1).optional(),
});
export type ColumnPageQuery = z.infer<typeof ColumnPageQuerySchema>;

export const ColumnPageSchema = z.object({
  columnId: z.string().min(1),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(COLUMN_PAGE_SIZE_MAX),
  items: z.array(LagebildEntrySchema).max(COLUMN_PAGE_SIZE_MAX),
  nextCursor: z.string().nullable(),
  total: z.number().int().min(0),
});
export type ColumnPage = z.infer<typeof ColumnPageSchema>;

export const TicketImageQuerySchema = z.object({
  ticketKey: z.string().min(1),
  attachmentId: z.string().min(1),
  maxEdge: z.number().int().min(1).max(IMAGE_MAX_EDGE_PX).default(IMAGE_MAX_EDGE_PX),
});
export type TicketImageQuery = z.infer<typeof TicketImageQuerySchema>;
