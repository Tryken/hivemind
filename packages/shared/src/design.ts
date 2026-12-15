import { z } from 'zod';

/** HIVE-33: Entwürfe aus `design/` des Repos, von der Windows-App über den Tunnel synchronisiert. */
export const DESIGN_ALLOWED_EXT = ['html', 'css', 'json', 'md', 'svg', 'png', 'jpg', 'jpeg', 'webp'] as const;
export const DESIGN_TEXT_EXT = ['html', 'css', 'json', 'md', 'svg'] as const;
export const DESIGN_MAX_FILE_BYTES = 2_000_000;
export const DESIGN_MAX_FILES = 200;
/** Gesamtgröße eines Sync-Pakets (Dekodiert); größere Stände gehen in mehreren Paketen. */
export const DESIGN_MAX_SYNC_BYTES = 8_000_000;
export const DESIGN_MAX_PATH = 200;
export const DESIGN_SHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const DESIGN_MAX_SHOT_BYTES = 10_000_000;

const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;

/** Relativer Pfad innerhalb von design/: nur Whitelist-Zeichen und -Endungen, nie `..`, nie absolut. */
export function isSafeDesignPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > DESIGN_MAX_PATH) return false;
  const segments = path.split('/');
  if (!segments.every((s) => SEGMENT_RE.test(s) && !s.includes('..') && !s.endsWith('.'))) return false;
  const ext = /\.([A-Za-z0-9]+)$/.exec(segments[segments.length - 1]!)?.[1]?.toLowerCase();
  return ext !== undefined && (DESIGN_ALLOWED_EXT as readonly string[]).includes(ext);
}

export const DesignPathSchema = z.string().refine(isSafeDesignPath, 'Ungültiger Design-Pfad');

export const DesignFileSchema = z.object({
  path: DesignPathSchema,
  encoding: z.enum(['utf8', 'base64']),
  data: z.string().max(DESIGN_MAX_FILE_BYTES * 2),
});
export type DesignFile = z.infer<typeof DesignFileSchema>;

/**
 * Tunnel-Methode `design.sync`: `files` sind nur die geänderten Dateien (Delta), `present` listet alle Pfade,
 * die im Repo noch existieren; alles andere wird auf dem Server gelöscht.
 */
export const DesignSyncSchema = z.object({
  repoPath: z.string().min(1).max(500),
  files: z.array(DesignFileSchema).max(DESIGN_MAX_FILES),
  present: z.array(DesignPathSchema).max(DESIGN_MAX_FILES * 5),
});
export type DesignSync = z.infer<typeof DesignSyncSchema>;

export const DesignScreenshotSchema = z.object({ name: z.string(), url: z.string(), createdAt: z.string() });
export type DesignScreenshot = z.infer<typeof DesignScreenshotSchema>;

export const DesignDraftSchema = z.object({
  /** Kennung wie P-02 (Dateiname-Präfix), sonst der Dateiname ohne Endung */
  id: z.string(),
  name: z.string(),
  path: z.string(),
  /** Bild neben dem Entwurf (gleicher Name), sonst null → skalierte iframe-Vorschau */
  previewUrl: z.string().nullable(),
  screenshots: z.array(DesignScreenshotSchema),
});
export type DesignDraft = z.infer<typeof DesignDraftSchema>;

/** HIVE-133: where the shown state comes from. `github` = read by the server itself, `machine` = fallback via the app. */
export const DesignStandSchema = z.object({
  source: z.enum(['github', 'machine']),
  /** branch the state was read from (base branch or ticket branch) */
  ref: z.string().nullable(),
  commit: z.string().nullable(),
  /** why the machine path was used (limit, no access, …) */
  fallbackReason: z.string().nullable(),
  /** HIVE-133: files in which the machine's base branch differs from GitHub (0 = equal); unset = never compared */
  machineDiffers: z.number().int().nonnegative().optional(),
});
export type DesignStand = z.infer<typeof DesignStandSchema>;

/** Branch names the server accepts as `ref`: no `..`, no leading dash or slash. */
export function isSafeRef(ref: unknown): ref is string {
  return (
    typeof ref === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(ref) &&
    !ref.includes('..') &&
    !ref.includes('//') &&
    !ref.endsWith('/') &&
    !ref.endsWith('.lock')
  );
}

export const DesignListSchema = z.object({
  stand: DesignStandSchema.nullable().optional(),
  drafts: z.array(DesignDraftSchema),
  syncedAt: z.string().nullable(),
  /** HIVE-105: files the server holds / reason of the last failed sync */
  fileCount: z.number().int().nonnegative(),
  syncError: z.string().nullable(),
});
export type DesignList = z.infer<typeof DesignListSchema>;

export const DesignTokensSchema = z.object({ json: z.string().nullable(), css: z.string().nullable() });
export type DesignTokens = z.infer<typeof DesignTokensSchema>;

/** `P-02-board.html` → { id: 'P-02', name: 'board' }; ohne Kennung: id = Dateiname ohne Endung */
export function parseDraftName(path: string): { id: string; name: string } {
  const file = path.split('/').pop() ?? path;
  const stem = file.replace(/\.[^.]+$/, '');
  const m = /^([A-Za-z]{1,4}-\d{1,4})(?:[-_ ]+(.*))?$/.exec(stem);
  if (!m) return { id: stem, name: stem };
  return { id: m[1]!.toUpperCase(), name: m[2]?.trim() || m[1]!.toUpperCase() };
}

export const DESIGN_REF_RE = /\bDesign:\s*([A-Za-z]{1,4}-\d{1,4})\b/g;

/** Macht „Design: P-02“ in Markdown zum Link auf die Designseite des Projekts. */
export function linkDesignRefs(markdown: string, projectKey: string): string {
  return markdown.replace(
    DESIGN_REF_RE,
    (_m, id: string) => `[Design: ${id.toUpperCase()}](/p/${projectKey}/design?d=${id.toUpperCase()})`,
  );
}
