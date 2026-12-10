import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import type { UpdateSettings, UpdateTriggerResult } from '@ab/shared';
import { decrypt, encrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { appSettings } from '../db/schema';
import type { UpdateTrigger } from './update-trigger';

const SETTING_KEY = 'updateWebhookEnc';
export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_FETCH = Symbol('WEBHOOK_FETCH');
export const WEBHOOK_RESOLVE = Symbol('WEBHOOK_RESOLVE');
export type Resolver = (host: string) => Promise<string[]>;

const defaultResolve: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

/** Link-local (169.254.0.0/16, fe80::/10) and the AWS IPv6 metadata address. Private ranges stay allowed. */
export function isBlockedAddress(address: string): boolean {
  let a = address.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1]!;
  if (isIP(a) === 4) return a.startsWith('169.254.');
  if (isIP(a) === 6) {
    if (/^fe[89ab]/.test(a)) return true;
    return a === 'fd00:ec2::254' || a === 'fd00:ec2:0:0:0:0:0:254';
  }
  return false;
}

/** Throws 400 (without the value) unless the text is an http(s) URL that does not point at a metadata address. */
export function validateWebhookUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('Webhook-Adresse ist keine gültige URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new BadRequestException('Webhook-Adresse muss mit http:// oder https:// beginnen');
  if (isBlockedAddress(url.hostname)) throw new BadRequestException('Diese Adresse ist nicht erlaubt');
  return url;
}

/** Host plus an ellipsis; path, query and credentials (which hold the secret) are never shown. */
export function maskWebhook(url: URL): string {
  return `${url.host}…`;
}

/**
 * Update via POST to a webhook (first adapter: Portainer container/stack webhook). The URL is a secret:
 * stored AES-GCM encrypted, never logged, never returned, never part of an error message.
 */
@Injectable()
export class WebhookUpdateTrigger implements UpdateTrigger {
  readonly name = 'webhook';
  private readonly log = new Logger('UpdateWebhook');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(WEBHOOK_FETCH) private readonly fetcher: typeof fetch,
    @Inject(WEBHOOK_RESOLVE) private readonly resolve: Resolver,
  ) {}

  private async read(): Promise<URL | null> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, SETTING_KEY));
    if (typeof row?.value !== 'string') return null;
    try {
      return new URL(decrypt(row.value, this.config.appSecret));
    } catch {
      return null; // e.g. APP_SECRET changed: treated as not configured
    }
  }

  async settings(): Promise<UpdateSettings> {
    const url = await this.read();
    return { webhookConfigured: !!url, webhookMasked: url ? maskWebhook(url) : null };
  }

  async configure(raw: string | null): Promise<UpdateSettings> {
    if (raw === null || raw === '') {
      await this.db.delete(appSettings).where(eq(appSettings.key, SETTING_KEY));
      return this.settings();
    }
    const value = encrypt(validateWebhookUrl(raw).toString(), this.config.appSecret);
    await this.db
      .insert(appSettings)
      .values({ key: SETTING_KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    return this.settings();
  }

  async trigger(): Promise<UpdateTriggerResult> {
    const url = await this.read();
    if (!url) return { result: 'error', httpStatus: null };
    try {
      // re-check at call time: a hostname could resolve to a metadata address (DNS rebinding)
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(host) ? [host] : await this.resolve(host);
      if (addresses.some(isBlockedAddress)) return { result: 'error', httpStatus: null };
      const res = await this.fetcher(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      if (res.status >= 200 && res.status < 300) return { result: 'ok' };
      this.log.warn(`Update-Webhook antwortete mit HTTP ${res.status}`);
      return { result: 'error', httpStatus: res.status };
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      // deliberately no error text: undici errors can carry the target
      this.log.warn(timedOut ? 'Update-Webhook: Zeitüberschreitung' : 'Update-Webhook nicht erreichbar');
      return timedOut ? { result: 'timeout' } : { result: 'error', httpStatus: null };
    }
  }
}

export { defaultResolve };
