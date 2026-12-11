import { createHash } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import {
  redirectMatches,
  type AuthorizeParams,
  type ClientRegistration,
  type ConsentInfo,
  type OAuthGrant,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { oauthClients, oauthCodes, oauthGrants, projects } from '../db/schema';
import { randomToken, safeEqual, sha256 } from '../common/crypto';

export const OAUTH_CLOCK = Symbol('OAUTH_CLOCK');
export const CODE_TTL_MS = 10 * 60_000;
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_MS = 30 * 24 * 3600_000;

/** RFC 6749 error, answered as `{ error, error_description }` with status 400. */
export class OAuthError extends Error {
  constructor(
    readonly error: 'invalid_request' | 'invalid_grant' | 'unsupported_grant_type',
    description: string,
  ) {
    super(description);
  }
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** Who calls the MCP endpoint: the consenting user, restricted to the chosen projects (null = all). */
export interface McpPrincipal {
  grantId: string;
  userId: string;
  projectIds: string[] | null;
}

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

@Injectable()
export class OAuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OAUTH_CLOCK) private readonly now: () => number,
  ) {}

  /** RFC 7591: public clients only (no secret); PKCE protects the code. */
  async register(input: ClientRegistration) {
    const id = `hm_c_${randomToken()}`;
    const name = input.client_name ?? 'MCP-Client';
    await this.db.insert(oauthClients).values({ id, name, redirectUris: input.redirect_uris });
    return {
      client_id: id,
      client_name: name,
      redirect_uris: input.redirect_uris,
      token_endpoint_auth_method: 'none' as const,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_id_issued_at: Math.floor(this.now() / 1000),
    };
  }

  /** Validates client + redirect before anything is shown or redirected (no open redirect). */
  async client(params: Pick<AuthorizeParams, 'client_id' | 'redirect_uri'>) {
    const [client] = await this.db.select().from(oauthClients).where(eq(oauthClients.id, params.client_id));
    if (!client) throw new NotFoundException('Unbekannter Client');
    if (!client.redirectUris.some((r) => redirectMatches(r, params.redirect_uri)))
      throw new BadRequestException('redirect_uri passt nicht zum Client');
    return client;
  }

  async consentInfo(params: AuthorizeParams): Promise<ConsentInfo> {
    const client = await this.client(params);
    const host = new URL(params.redirect_uri).hostname;
    const rows = await this.db.select().from(projects).orderBy(projects.name);
    return {
      clientName: client.name,
      redirectHost: host,
      loopbackOnly: client.redirectUris.every((r) => /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r)),
      projects: rows.map((p) => ({ id: p.id, key: p.key, name: p.name })),
    };
  }

  /** Returns the URL the browser goes to next: back to the client with `code` or `error=access_denied`. */
  async decide(userId: string, params: AuthorizeParams, allow: boolean, projectIds: string[] | null): Promise<string> {
    await this.client(params);
    const back = new URL(params.redirect_uri);
    if (params.state !== undefined) back.searchParams.set('state', params.state);
    if (!allow) {
      back.searchParams.set('error', 'access_denied');
      return back.toString();
    }
    if (projectIds) {
      const found = await this.db.select({ id: projects.id }).from(projects).where(inArray(projects.id, projectIds));
      if (found.length !== projectIds.length) throw new BadRequestException('Unbekanntes Projekt');
    }
    await this.db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date(this.now())));
    const code = randomToken();
    await this.db.insert(oauthCodes).values({
      codeHash: sha256(code),
      clientId: params.client_id,
      userId,
      redirectUri: params.redirect_uri,
      codeChallenge: params.code_challenge,
      projectIds,
      expiresAt: new Date(this.now() + CODE_TTL_MS),
    });
    back.searchParams.set('code', code);
    return back.toString();
  }

  async token(body: Record<string, unknown>): Promise<TokenResponse> {
    const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : undefined);
    const grantType = str('grant_type');
    if (grantType === 'authorization_code') return this.exchangeCode(str);
    if (grantType === 'refresh_token') return this.refresh(str);
    throw new OAuthError('unsupported_grant_type', 'grant_type muss authorization_code oder refresh_token sein');
  }

  private async exchangeCode(str: (k: string) => string | undefined): Promise<TokenResponse> {
    const code = str('code');
    const verifier = str('code_verifier');
    const clientId = str('client_id');
    const redirectUri = str('redirect_uri');
    if (!code || !verifier || !clientId || !redirectUri)
      throw new OAuthError('invalid_request', 'code, code_verifier, client_id und redirect_uri sind Pflicht');
    // single use: delete first, then check (a replayed code finds nothing)
    const [row] = await this.db.delete(oauthCodes).where(eq(oauthCodes.codeHash, sha256(code))).returning();
    if (!row || row.expiresAt.getTime() < this.now()) throw new OAuthError('invalid_grant', 'Code ungültig oder abgelaufen');
    if (row.clientId !== clientId || row.redirectUri !== redirectUri)
      throw new OAuthError('invalid_grant', 'Code gehört zu einem anderen Client');
    if (!safeEqual(challengeOf(verifier), row.codeChallenge)) throw new OAuthError('invalid_grant', 'PKCE-Prüfung fehlgeschlagen');
    const tokens = this.newTokens();
    await this.db.insert(oauthGrants).values({
      clientId,
      userId: row.userId,
      projectIds: row.projectIds,
      ...tokens.rows,
    });
    return tokens.response;
  }

  /** Rotation: the old refresh token dies with this call, so a stolen copy is useless once Claude refreshed. */
  private async refresh(str: (k: string) => string | undefined): Promise<TokenResponse> {
    const refresh = str('refresh_token');
    if (!refresh) throw new OAuthError('invalid_request', 'refresh_token fehlt');
    const clientId = str('client_id');
    const tokens = this.newTokens();
    // one atomic update: a used, revoked, expired or foreign refresh token matches nothing
    const [updated] = await this.db
      .update(oauthGrants)
      .set(tokens.rows)
      .where(
        and(
          eq(oauthGrants.refreshHash, sha256(refresh)),
          isNull(oauthGrants.revokedAt),
          gt(oauthGrants.refreshExpiresAt, new Date(this.now())),
          clientId ? eq(oauthGrants.clientId, clientId) : undefined,
        ),
      )
      .returning({ id: oauthGrants.id });
    if (!updated) throw new OAuthError('invalid_grant', 'Refresh-Token ungültig, abgelaufen oder schon benutzt');
    return tokens.response;
  }

  private newTokens() {
    const access = `hm_at_${randomToken()}`;
    const refresh = `hm_rt_${randomToken()}`;
    return {
      rows: {
        accessHash: sha256(access),
        accessExpiresAt: new Date(this.now() + ACCESS_TTL_S * 1000),
        refreshHash: sha256(refresh),
        refreshExpiresAt: new Date(this.now() + REFRESH_TTL_MS),
      },
      response: {
        access_token: access,
        token_type: 'Bearer' as const,
        expires_in: ACCESS_TTL_S,
        refresh_token: refresh,
        scope: 'hivemind',
      },
    };
  }

  /** Bearer check for /api/mcp; null for unknown, expired or revoked tokens. */
  async authenticate(header: string | undefined): Promise<McpPrincipal | null> {
    const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return null;
    const [grant] = await this.db
      .select()
      .from(oauthGrants)
      .where(
        and(
          eq(oauthGrants.accessHash, sha256(token)),
          isNull(oauthGrants.revokedAt),
          gt(oauthGrants.accessExpiresAt, new Date(this.now())),
        ),
      );
    if (!grant) return null;
    await this.db.update(oauthGrants).set({ lastUsedAt: new Date(this.now()) }).where(eq(oauthGrants.id, grant.id));
    return { grantId: grant.id, userId: grant.userId, projectIds: grant.projectIds };
  }

  async grants(userId: string): Promise<OAuthGrant[]> {
    const rows = await this.db
      .select({ g: oauthGrants, name: oauthClients.name })
      .from(oauthGrants)
      .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
      .where(
        and(
          eq(oauthGrants.userId, userId),
          isNull(oauthGrants.revokedAt),
          gt(oauthGrants.refreshExpiresAt, new Date(this.now())),
        ),
      )
      .orderBy(desc(oauthGrants.createdAt));
    const all = await this.db.select({ id: projects.id, key: projects.key }).from(projects);
    const keyOf = new Map(all.map((p) => [p.id, p.key]));
    return rows.map(({ g, name }) => ({
      id: g.id,
      clientName: name,
      projects: g.projectIds ? g.projectIds.map((id) => keyOf.get(id)).filter((k): k is string => !!k) : null,
      createdAt: g.createdAt.toISOString(),
      lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    }));
  }

  async revoke(userId: string, id: string): Promise<void> {
    const [row] = await this.db
      .update(oauthGrants)
      .set({ revokedAt: new Date(this.now()) })
      .where(and(eq(oauthGrants.id, id), eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt)))
      .returning({ id: oauthGrants.id });
    if (!row) throw new NotFoundException('Verbindung nicht gefunden');
  }
}
