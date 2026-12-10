import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  LoginInputSchema,
  SetupInputSchema,
  TotpInputSchema,
  type AuthStatus,
  type LoginResponse,
  type MeResponse,
  type TotpSetupResponse,
} from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { parseBody } from '../common/zod';
import { AuthService } from './auth.service';
import { SessionsService, SESSION_TTL_MS } from './sessions.service';
import { SESSION_COOKIE, type AuthedRequest } from './auth.guard';
import { AllowPendingMfa, Public } from './public.decorator';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('status')
  async status(): Promise<AuthStatus> {
    return { setupRequired: await this.auth.setupRequired() };
  }

  @Public()
  @Post('setup')
  @HttpCode(201)
  async setup(@Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply): Promise<LoginResponse> {
    this.setCookie(res, await this.auth.setup(parseBody(SetupInputSchema, body)));
    return { mfaRequired: false };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply): Promise<LoginResponse> {
    const { token, mfaRequired } = await this.auth.login(parseBody(LoginInputSchema, body));
    this.setCookie(res, token);
    return { mfaRequired };
  }

  @AllowPendingMfa()
  @Post('totp/verify')
  @HttpCode(204)
  async verify(@Req() req: AuthedRequest, @Body() body: unknown): Promise<void> {
    const s = req.session!;
    await this.auth.verifyLoginCode(s.id, s.userId, parseBody(TotpInputSchema, body).code);
  }

  @Post('totp/setup')
  @HttpCode(200)
  startTotp(@Req() req: AuthedRequest): Promise<TotpSetupResponse> {
    return this.auth.startTotpSetup(req.session!.userId);
  }

  @Post('totp/enable')
  @HttpCode(204)
  async enableTotp(@Req() req: AuthedRequest, @Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply) {
    this.setCookie(res, await this.auth.enableTotp(req.session!.userId, parseBody(TotpInputSchema, body).code));
  }

  @Get('me')
  me(@Req() req: AuthedRequest): Promise<MeResponse> {
    return this.auth.me(req.session!.userId);
  }

  @AllowPendingMfa()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: FastifyReply): Promise<void> {
    await this.sessions.revoke(req.session!.id);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  private setCookie(res: FastifyReply, token: string) {
    res.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      // auto: Secure only over https (trustProxy reads X-Forwarded-Proto), else the browser drops the cookie on http
      secure: this.config.cookieSecure === 'auto' ? res.request.protocol === 'https' : this.config.cookieSecure,
      path: '/',
      maxAge: SESSION_TTL_MS / 1000,
    });
  }
}
