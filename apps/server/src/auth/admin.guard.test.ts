import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { ExecutionContext } from '@nestjs/common';
import { ADMIN_REQUIRED } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { DB, type Db } from '../db/db';
import { users } from '../db/schema';
import { SessionsService } from './sessions.service';
import { AdminGuard } from './admin.guard';

const ctx = (session: unknown) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ session }) }) }) as unknown as ExecutionContext;

describe('AdminGuard', () => {
  const guard = new AdminGuard();

  it('lets admins through', () => {
    expect(guard.canActivate(ctx({ role: 'admin' }))).toBe(true);
  });

  it('answers 403 for members and missing sessions', () => {
    for (const session of [{ role: 'member' }, undefined]) {
      expect(() => guard.canActivate(ctx(session))).toThrowError(ADMIN_REQUIRED);
      try {
        guard.canActivate(ctx(session));
      } catch (e) {
        expect((e as { getStatus(): number }).getStatus()).toBe(403);
      }
    }
  });
});

describe('user role', () => {
  it('first account is admin; sessions and /me follow the DB role live', async () => {
    const app = await createTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'sven', password: 'a-long-test-passphrase' },
    });
    const cookies = sessionCookie(res);
    const me = () => app.inject({ method: 'GET', url: '/api/auth/me', cookies });
    expect((await me()).json()).toMatchObject({ role: 'admin' });
    const info = await app.get(SessionsService).find(cookies.hm_session);
    expect(info?.role).toBe('admin');

    await app.get<Db>(DB).update(users).set({ role: 'member' }).where(eq(users.id, info!.userId));
    expect((await me()).json()).toMatchObject({ role: 'member' });
    expect((await app.get(SessionsService).find(cookies.hm_session))?.role).toBe('member');
    await app.close();
  });
});
