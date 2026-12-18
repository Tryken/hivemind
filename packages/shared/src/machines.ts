import { z } from 'zod';

/**
 * F-31: the local app generates a long random token, shows it once, and you paste it into the
 * server UI together with a name. The server keeps only a hash.
 */
export const MACHINE_TOKEN_PREFIX = 'hm_mt_';
/** prefix + 43 base64url chars (32 random bytes) */
export const MACHINE_TOKEN_RE = /^hm_mt_[A-Za-z0-9_-]{43}$/;
export const isMachineToken = (v: string): boolean => MACHINE_TOKEN_RE.test(v);

export const MachineNameSchema = z.string().trim().min(1, 'Name fehlt').max(60);

export const RegisterMachineInputSchema = z.object({
  name: MachineNameSchema,
  token: z.string().trim().regex(MACHINE_TOKEN_RE, 'Das ist kein Rechner-Token aus der Hivemind-App'),
});
export type RegisterMachineInput = z.infer<typeof RegisterMachineInputSchema>;

/** HIVE-36: rename and/or switch central Claude-token distribution for this machine (default off) */
export const UpdateMachineInputSchema = z
  .object({ name: MachineNameSchema.optional(), claudeTokenEnabled: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.claudeTokenEnabled !== undefined, 'Keine Änderung angegeben');
export type UpdateMachineInput = z.infer<typeof UpdateMachineInputSchema>;

/** HIVE-129: warning threshold for free disk space */
export const LOW_DISK_BYTES = 10 * 1024 ** 3;

/** HIVE-129: result of the last tidy-up (app start or button) */
export const CleanupResultSchema = z.object({
  at: z.string(),
  trigger: z.enum(['start', 'manual']),
  removed: z.object({ worktrees: z.number().int(), caches: z.number().int(), trash: z.number().int() }),
  skipped: z.array(z.object({ what: z.string(), reason: z.string() })),
  errors: z.array(z.string()),
});
export type CleanupResult = z.infer<typeof CleanupResultSchema>;

export const HealthCheckSchema = z.object({
  id: z.enum(['git', 'node', 'pnpm', 'gh', 'codegraph', 'claude']),
  label: z.string(),
  status: z.enum(['ok', 'bad', 'unknown']),
  text: z.string(),
});

/** HIVE-129: what the app measures and reports over the tunnel (never follows junctions) */
export const MachineHealthSchema = z.object({
  measuredAt: z.string(),
  worktrees: z.object({ count: z.number().int(), bytes: z.number() }),
  caches: z.object({ generations: z.number().int(), bytes: z.number(), newestComplete: z.boolean().nullable() }),
  trash: z.object({ folders: z.number().int(), bytes: z.number() }),
  disk: z.object({ drive: z.string(), freeBytes: z.number(), totalBytes: z.number() }),
  lastCleanup: CleanupResultSchema.nullable(),
  checks: z.array(HealthCheckSchema),
});
export type MachineHealth = z.infer<typeof MachineHealthSchema>;

/** `busy`: an agent runs on the machine, nothing was touched */
export const MachineCleanupResponseSchema = z.object({
  result: z.enum(['done', 'busy']),
  activeTickets: z.array(z.string()).optional(),
  health: MachineHealthSchema.optional(),
});
export type MachineCleanupResponse = z.infer<typeof MachineCleanupResponseSchema>;

export const MachineSchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  appVersion: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  /** HIVE-36: machine may receive the server's Claude token over the tunnel */
  claudeTokenEnabled: z.boolean().default(false),
  /** HIVE-129: last reported health, also while offline */
  health: MachineHealthSchema.nullable().default(null),
  createdAt: z.string(),
});
export type Machine = z.infer<typeof MachineSchema>;

export type MachineEvent =
  | { name: 'machine.upserted'; data: Machine }
  | { name: 'machine.deleted'; data: { id: string } };

/** RPC methods the server may call on a machine. Grows with M4 (agent runs). */
export const MachineMethodSchema = z.enum(['ping', 'machine.info', 'app.update', 'claude.token', 'machine.cleanup', 'machine.settings']);

/** HIVE-249: settings the connector may change on a machine (the app applies them to itself only) */
export const SetMachineSettingsSchema = z
  .object({ logToServer: z.boolean().optional(), autostart: z.boolean().optional() })
  .refine((v) => v.logToServer !== undefined || v.autostart !== undefined, 'Keine Änderung angegeben');
export type SetMachineSettings = z.infer<typeof SetMachineSettingsSchema>;
export const MachineSettingsResultSchema = z.object({ logToServer: z.boolean(), autostart: z.boolean() });
export type MachineSettingsResult = z.infer<typeof MachineSettingsResultSchema>;

/**
 * HIVE-36: server → machine push of the Claude token (`token: null` = discard). Sent only over the tunnel.
 * Apps that don't know the method answer with an error, which the server ignores.
 */
export const ClaudeTokenPushSchema = z.object({ token: z.string().min(1).nullable() });
export type ClaudeTokenPush = z.infer<typeof ClaudeTokenPushSchema>;

/** HIVE-49: result of a forced app update (only with auto-update switched on in the app) */
export const AppUpdateResultSchema = z.object({
  result: z.enum(['installing', 'current', 'busy', 'disabled', 'dev', 'building']),
  version: z.string().optional(),
  /** HIVE-64: with `busy`, the tickets the app considers active */
  activeTickets: z.array(z.string()).optional(),
});
export type AppUpdateResult = z.infer<typeof AppUpdateResultSchema>;
export type MachineMethod = z.infer<typeof MachineMethodSchema>;

export const MachineInfoSchema = z.object({
  appVersion: z.string(),
  platform: z.string(),
  hostname: z.string(),
  /** what the user set in the app; never the machine token itself (optional: older apps don't send it) */
  settings: z
    .object({
      serverUrl: z.string(),
      machineName: z.string(),
      autostart: z.boolean(),
      autoUpdate: z.boolean().optional(),
      logToServer: z.boolean().optional(),
    })
    .optional(),
  machineTokenSet: z.boolean().optional(),
  /** HIVE-155: last app log lines (masked) and the last warnings/errors */
  log: z.object({ tail: z.array(z.string()), errors: z.array(z.string()) }).optional(),
});
export type MachineInfo = z.infer<typeof MachineInfoSchema>;

/** HIVE-155: app → server push of new log entries (option "Protokoll an den Server senden"); method `machine.log.push` */
export const MachineLogPushSchema = z.object({ lines: z.array(z.string().max(8_000)).max(500) });
export type MachineLogPush = z.infer<typeof MachineLogPushSchema>;
/** at most this many bytes of log are kept on the server per machine, oldest entries first out */
export const MACHINE_LOG_MAX_BYTES = 10 * 1024 * 1024;

/** HIVE-155: log stored on the server (readable while the machine is offline) */
export const StoredMachineLogSchema = z.object({ lines: z.array(z.string()), updatedAt: z.string().nullable() });
export type StoredMachineLog = z.infer<typeof StoredMachineLogSchema>;

export const PingResultSchema = z.object({ roundTripMs: z.number().nonnegative() });
export type PingResult = z.infer<typeof PingResultSchema>;

/** WS close codes on the machine tunnel */
export const TUNNEL_CLOSE = { unauthorized: 4401, revoked: 4403, replaced: 4409 } as const;
