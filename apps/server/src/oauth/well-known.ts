import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MCP_PATH, OAUTH_SCOPE } from '@ab/shared';

/** Public base URL: PUBLIC_URL if set, else what the client used (trustProxy reads X-Forwarded-*). */
export function baseUrl(req: FastifyRequest, publicUrl?: string): string {
  return (publicUrl ?? `${req.protocol}://${req.hostname}`).replace(/\/+$/, '');
}

export const resourceMetadataUrl = (base: string) => `${base}/.well-known/oauth-protected-resource${MCP_PATH}`;

export function protectedResource(base: string) {
  return {
    resource: `${base}${MCP_PATH}`,
    authorization_servers: [base],
    scopes_supported: [OAUTH_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Hivemind',
  };
}

export function authorizationServer(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/api/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [OAUTH_SCOPE],
  };
}

/** RFC 9728 + RFC 8414 discovery, outside the /api prefix (Nest already parses form-urlencoded bodies). */
export function registerOAuthHttp(fastify: FastifyInstance, publicUrl?: string): void {
  const pr = (req: FastifyRequest) => protectedResource(baseUrl(req, publicUrl));
  fastify.get('/.well-known/oauth-protected-resource', async (req) => pr(req));
  fastify.get(`/.well-known/oauth-protected-resource${MCP_PATH}`, async (req) => pr(req));
  fastify.get('/.well-known/oauth-authorization-server', async (req) =>
    authorizationServer(baseUrl(req, publicUrl)),
  );
}
