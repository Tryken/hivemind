import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { DB, type Db } from '../db/db';
import type { UserRole } from '@ab/shared';
import { sessions, users } from '../db/schema';
import { randomToken, sha256 } from '../common/crypto';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface SessionInfo {
  id: string;
  userId: string;
  mfaPassed: boolean;
  role: UserRole;
}

@Injectable()
export class SessionsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Returns the raw token for the cookie; only its hash is stored. */
  async create(userId: string, mfaPassed: boolean, now = Date.now()): Promise<string> {
    const token = randomToken();
    await this.db
      .insert(sessions)
      .values({ id: sha256(token), userId, mfaPassed, expiresAt: new Date(now + SESSION_TTL_MS) });
    return token;
  }

  async find(token: string | undefined, now = Date.now()): Promise<SessionInfo | null> {
    if (!token) return null;
    const [row] = await this.db
      .select({ id: sessions.id, userId: sessions.userId, mfaPassed: sessions.mfaPassed, role: users.role })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date(now))));
    return row ?? null;
  }

  async markMfaPassed(sessionId: string): Promise<void> {
    await this.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.id, sessionId));
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }
}
