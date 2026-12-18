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

export const ColumnPageQuerySchema = z.object({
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
