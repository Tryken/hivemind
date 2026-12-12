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

export const UpdateMachineInputSchema = z.object({ name: MachineNameSchema });
export type UpdateMachineInput = z.infer<typeof UpdateMachineInputSchema>;

export const MachineSchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  appVersion: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Machine = z.infer<typeof MachineSchema>;

export type MachineEvent =
  | { name: 'machine.upserted'; data: Machine }
  | { name: 'machine.deleted'; data: { id: string } };

/** RPC methods the server may call on a machine. Grows with M4 (agent runs). */
export const MachineMethodSchema = z.enum(['ping', 'machine.info', 'app.update']);

/** HIVE-49: result of a forced app update (only with auto-update switched on in the app) */
export const AppUpdateResultSchema = z.object({
  result: z.enum(['installing', 'current', 'busy', 'disabled', 'dev']),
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
    .object({ serverUrl: z.string(), machineName: z.string(), autostart: z.boolean(), autoUpdate: z.boolean().optional() })
    .optional(),
  machineTokenSet: z.boolean().optional(),
});
export type MachineInfo = z.infer<typeof MachineInfoSchema>;

export const PingResultSchema = z.object({ roundTripMs: z.number().nonnegative() });
export type PingResult = z.infer<typeof PingResultSchema>;

/** WS close codes on the machine tunnel */
export const TUNNEL_CLOSE = { unauthorized: 4401, revoked: 4403, replaced: 4409 } as const;
