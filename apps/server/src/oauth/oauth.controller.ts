import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  AuthorizeParamsSchema,
  ClientRegistrationSchema,
  ConsentDecisionSchema,
  type ConsentInfo,
  type OAuthGrant,
} from '@ab/shared';
import { parseBody } from '../common/zod';
import { Public } from '../auth/public.decorator';
import type { AuthedRequest } from '../auth/auth.guard';
import { OAuthError, OAuthService } from './oauth.service';

const noStore = (res: FastifyReply) => res.header('cache-control', 'no-store').header('pragma', 'no-cache');

/** M9-A: OAuth 2.1 authorization server for the MCP connector. Consent runs in the web app with the normal login. */
@Controller('oauth')
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Public()
  @Post('register')
  async register(@Body() body: unknown, @Res() res: FastifyReply) {
    const parsed = ClientRegistrationSchema.safeParse(body);
    if (!parsed.success)
      return res.code(400).send({
        error: 'invalid_client_metadata',
        error_description: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', '),
      });
    return res.code(201).send(await this.oauth.register(parsed.data));
  }

  /** Entry point of the flow: checks client + redirect, then hands over to the consent page (login first if needed). */
  @Public()
  @Get('authorize')
  async authorize(@Query() query: Record<string, string>, @Res() res: FastifyReply) {
    const params = parseBody(AuthorizeParamsSchema, query);
    await this.oauth.client(params);
    return res.redirect(302, `/oauth/consent?${new URLSearchParams(params).toString()}`);
  }

  @Get('consent')
  consent(@Query() query: Record<string, string>): Promise<ConsentInfo> {
    return this.oauth.consentInfo(parseBody(AuthorizeParamsSchema, query));
  }

  @Post('consent')
  @HttpCode(200)
  async decide(@Body() body: unknown, @Req() req: AuthedRequest): Promise<{ redirect: string }> {
    const d = parseBody(ConsentDecisionSchema, body);
    return { redirect: await this.oauth.decide(req.session!.userId, d.params, d.allow, d.projectIds) };
  }

  @Public()
  @Post('token')
  async token(@Body() body: unknown, @Res() res: FastifyReply) {
    noStore(res);
    try {
      return res.code(200).send(await this.oauth.token((body ?? {}) as Record<string, unknown>));
    } catch (err) {
      /* v8 ignore next: database failures are no OAuth answer */
      if (!(err instanceof OAuthError)) throw err;
      return res.code(400).send({ error: err.error, error_description: err.message });
    }
  }

  @Get('grants')
  grants(@Req() req: AuthedRequest): Promise<OAuthGrant[]> {
    return this.oauth.grants(req.session!.userId);
  }

  @Delete('grants/:id')
  @HttpCode(204)
  revoke(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest): Promise<void> {
    return this.oauth.revoke(req.session!.userId, id);
  }
}
