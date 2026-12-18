import { z } from 'zod';

/** M9-A: OAuth 2.1 for the Hivemind MCP connector (Claude app, Claude Code). */
export const MCP_PATH = '/api/mcp';
export const OAUTH_SCOPE = 'hivemind';
export const CONNECTOR_AUTHOR = 'Claude (Connector)';

/** HIVE-244: connector tools that agents never get (the orchestrator only gets ORCHESTRATOR_OPS) */
export const CONNECTOR_ONLY_TOOLS = [
  'create_ticket',
  'delete_ticket',
  'restore_ticket',
  'delete_column',
  'server_settings',
  'ask_orchestrator',
  'read_orchestrator_chat',
] as const;

/** Redirect URIs a client may register: Claude's hosted callbacks, any https URL, or loopback (Claude Code). */
export function isAllowedRedirect(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
}

/** RFC 8252 §7.3: loopback redirects match regardless of port; everything else must match exactly. */
export function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  try {
    const a = new URL(registered);
    const b = new URL(requested);
    const loopback = (u: URL) => u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return (
      loopback(a) &&
      loopback(b) &&
      a.hostname === b.hostname &&
      a.pathname === b.pathname &&
      a.search === b.search
    );
  } catch {
    return false;
  }
}

export const ClientRegistrationSchema = z.object({
  client_name: z.string().trim().min(1).max(100).optional(),
  redirect_uris: z
    .array(z.string().max(500).refine(isAllowedRedirect, 'Ungültige redirect_uri'))
    .min(1)
    .max(10),
  token_endpoint_auth_method: z.literal('none').optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  scope: z.string().optional(),
});
export type ClientRegistration = z.infer<typeof ClientRegistrationSchema>;

/** Query of GET /api/oauth/authorize, passed on unchanged to the consent page. */
export const AuthorizeParamsSchema = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(500),
  code_challenge: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/, 'Ungültige code_challenge'),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(1000).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(500).optional(),
});
export type AuthorizeParams = z.infer<typeof AuthorizeParamsSchema>;

export const ConsentInfoSchema = z.object({
  clientName: z.string(),
  redirectHost: z.string(),
  loopbackOnly: z.boolean(),
  projects: z.array(z.object({ id: z.string(), key: z.string(), name: z.string() })),
});
export type ConsentInfo = z.infer<typeof ConsentInfoSchema>;

export const ConsentDecisionSchema = z.object({
  params: AuthorizeParamsSchema,
  allow: z.boolean(),
  /** null = all projects, also ones created later */
  projectIds: z.array(z.string().uuid()).min(1).nullable(),
});
export type ConsentDecision = z.infer<typeof ConsentDecisionSchema>;

/** A connected app under Einstellungen › Verbundene Apps. */
export const OAuthGrantSchema = z.object({
  id: z.string(),
  clientName: z.string(),
  projects: z.array(z.string()).nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type OAuthGrant = z.infer<typeof OAuthGrantSchema>;
