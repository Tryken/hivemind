import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { ALLOW_PENDING_MFA, IS_PUBLIC } from './public.decorator';
import { NOT_SIGNED_IN } from '@ab/shared';
import { SessionsService, type SessionInfo } from './sessions.service';

export const SESSION_COOKIE = 'hm_session';
export type AuthedRequest = FastifyRequest & { session?: SessionInfo };

/** Global guard: every route needs a session with passed 2FA unless marked otherwise. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const session = await this.sessions.find(req.cookies?.[SESSION_COOKIE]);
    if (!session) throw new UnauthorizedException(NOT_SIGNED_IN);
    if (!session.mfaPassed && !this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_MFA, targets)) {
      throw new UnauthorizedException('Zwei-Faktor-Code erforderlich');
    }
    req.session = session;
    return true;
  }
}
