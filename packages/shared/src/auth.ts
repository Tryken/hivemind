import { z } from 'zod';

export const UsernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[a-zA-Z0-9._-]+$/);
/** Long passphrases beat complexity rules; argon2 handles any length up to the cap. */
export const PasswordSchema = z.string().min(12).max(256);
export const TotpCodeSchema = z.string().regex(/^\d{6}$/);

export const SetupInputSchema = z.object({ username: UsernameSchema, password: PasswordSchema });
export const LoginInputSchema = z.object({
  username: z.string().trim().min(1).max(40),
  password: z.string().min(1).max(256),
});
export const TotpInputSchema = z.object({ code: TotpCodeSchema });

export type SetupInput = z.infer<typeof SetupInputSchema>;
export type LoginInput = z.infer<typeof LoginInputSchema>;
export type TotpInput = z.infer<typeof TotpInputSchema>;

export const LoginResponseSchema = z.object({ mfaRequired: z.boolean() });
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const USER_ROLES = ['admin', 'member'] as const;
export const UserRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof UserRoleSchema>;
export const DEFAULT_USER_ROLE: UserRole = 'member';

/** Server message when a signed-in user lacks the admin role. */
export const ADMIN_REQUIRED = 'Nur für Administratoren';

export const MeResponseSchema = z.object({
  username: z.string(),
  totpEnabled: z.boolean(),
  role: UserRoleSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const TotpSetupResponseSchema = z.object({ otpauthUri: z.string(), qrDataUrl: z.string() });
export type TotpSetupResponse = z.infer<typeof TotpSetupResponseSchema>;

export const AuthStatusSchema = z.object({ setupRequired: z.boolean() });
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

/** Server message when a request carries no valid session cookie; the login UI uses it to spot dropped cookies. */
export const NOT_SIGNED_IN = 'Nicht angemeldet';
