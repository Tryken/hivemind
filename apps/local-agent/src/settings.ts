import { z } from 'zod';

/** What the user enters once: server address and the machine token from the server UI (F-31). */
export const SettingsSchema = z.object({
  serverUrl: z
    .string()
    .trim()
    .url('Bitte eine vollständige Adresse eingeben, z. B. https://hivemind.example.de')
    .refine(
      (u) => /^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(u),
      'Nur https, außer für localhost',
    ),
  machineToken: z.string().trim().min(32, 'Der Token ist zu kurz, kopiere ihn vollständig aus der Oberfläche'),
  machineName: z.string().trim().min(1).max(60),
  autostart: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const defaultSettings = (hostname: string): Settings => ({
  serverUrl: '',
  machineToken: '',
  machineName: hostname,
  autostart: true,
});

export type SettingsResult = { ok: true; settings: Settings } | { ok: false; errors: Record<string, string> };

/** Validates form input and returns German messages per field for the settings window. */
export function validateSettings(input: unknown): SettingsResult {
  const r = SettingsSchema.safeParse(input);
  if (r.success) return { ok: true, settings: { ...r.data, serverUrl: r.data.serverUrl.replace(/\/+$/, '') } };
  const errors: Record<string, string> = {};
  for (const issue of r.error.issues) errors[String(issue.path[0] ?? 'form')] ??= issue.message;
  return { ok: false, errors };
}

/** Tunnel address derived from the server address (F-31): https → wss, path /api/machines/ws. */
export function tunnelUrl(serverUrl: string): string {
  const u = new URL(serverUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/api/machines/ws';
  return u.toString();
}

/** Merges a stored JSON blob over defaults; unknown or broken data falls back to defaults. */
export function parseStored(raw: string | null, hostname: string): Settings {
  const base = defaultSettings(hostname);
  if (!raw) return base;
  try {
    const parsed = SettingsSchema.partial().safeParse(JSON.parse(raw));
    return parsed.success ? { ...base, ...parsed.data } : base;
  } catch {
    return base;
  }
}
