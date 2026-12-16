import { createHmac, timingSafeEqual } from 'node:crypto';
import { Body, Controller, HttpCode, Inject, Post, Req, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Public } from '../auth/public.decorator';
import { CONFIG, type AppConfig } from '../config';
import { CiWaitService } from './ci-wait.service';
import { ScreenshotAttachService } from './screenshot-attach.service';

/** True when `signature` (`sha256=<hex>`) is the HMAC of the raw body under `secret`. */
export function validSignature(secret: string, raw: Buffer | string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** HIVE-167: GitHub webhook for `check_suite` / `workflow_run`; public route, the signature is the credential. */
@Controller('github')
export class CiWebhookController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly wait: CiWaitService,
    private readonly screenshots: ScreenshotAttachService,
  ) {}

  @Public()
  @Post('webhook')
  @HttpCode(202)
  async webhook(@Req() req: FastifyRequest & { rawBody?: Buffer }, @Body() body: unknown) {
    const secret = this.config.githubWebhookSecret;
    const sig = req.headers['x-hub-signature-256'];
    if (!secret || !req.rawBody || !validSignature(secret, req.rawBody, typeof sig === 'string' ? sig : undefined)) {
      throw new UnauthorizedException('Ungültige Signatur');
    }
    const event = req.headers['x-github-event'];
    if (event === 'push') {
      await this.screenshots.onPush((body ?? {}) as Parameters<ScreenshotAttachService['onPush']>[0]);
      return { ok: true };
    }
    const p = (body ?? {}) as { check_suite?: { head_sha?: string }; workflow_run?: { head_sha?: string } };
    const sha = event === 'check_suite' ? p.check_suite?.head_sha : event === 'workflow_run' ? p.workflow_run?.head_sha : undefined;
    if (sha) await this.wait.onSha(sha);
    return { ok: true };
  }
}
