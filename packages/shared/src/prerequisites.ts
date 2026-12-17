import { z } from 'zod';

/** Voraussetzungs-Check der Windows-App (HIVE-27): eine Komponente pro Eintrag. */
export const PrerequisiteIdSchema = z.enum(['git', 'node', 'pnpm', 'gh', 'codegraph', 'claude-login', 'repo-path']);
export type PrerequisiteId = z.infer<typeof PrerequisiteIdSchema>;

export const PrerequisiteResultSchema = z.object({
  id: PrerequisiteIdSchema,
  label: z.string(),
  /** nur für repo-path: der geprüfte Pfad */
  detail: z.string().optional(),
  status: z.enum(['ok', 'missing', 'error']),
  /** Version, auf die Ausgabe gekürzt */
  version: z.string().optional(),
  /** Hinweis bei missing/error */
  hint: z.string().optional(),
  /** Installationsbefehl zum Kopieren */
  installCommand: z.string().optional(),
});
export type PrerequisiteResult = z.infer<typeof PrerequisiteResultSchema>;
