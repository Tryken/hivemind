import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ADMIN_REQUIRED } from '@ab/shared';
import type { AuthedRequest } from './auth.guard';

/**
 * Use with `@UseGuards(AdminGuard)` on admin endpoints. Runs after the global AuthGuard,
 * which attaches the session (with the role read from the DB on every request).
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (req.session?.role !== 'admin') throw new ForbiddenException(ADMIN_REQUIRED);
    return true;
  }
}
