import { BadGatewayException, ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ServerUpdateAccepted, ServerUpdateInfo } from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';

export const WEBHOOK_TIMEOUT_MS = 8_000;
/** A second trigger inside this window is rejected (several tabs, double clicks). */
export const UPDATE_LOCK_MS = 5 * 60_000;
export const FETCH = Symbol('FETCH');

/** Calls the Portainer stack webhook. The URL is a secret: it never appears in errors or logs. */
@Injectable()
export class PortainerWebhookService {
  private lockedUntil = 0;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(FETCH) private readonly doFetch: typeof fetch,
  ) {}

  info(): ServerUpdateInfo {
    return { configured: !!this.config.portainerWebhookUrl, version: this.config.version };
  }

  async trigger(now = Date.now()): Promise<ServerUpdateAccepted> {
    const url = this.config.portainerWebhookUrl;
    if (!url) throw new ServiceUnavailableException('Aktualisierung nicht eingerichtet: PORTAINER_WEBHOOK_URL fehlt');
    if (now < this.lockedUntil) throw new ConflictException('Ein Update läuft bereits');
    const version = this.config.version;
    let status: number;
    try {
      const res = await this.doFetch(url, { method: 'POST', signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS) });
      status = res.status;
    } catch {
      // timeout or dropped connection: the container is most likely restarting right now
      this.lockedUntil = now + UPDATE_LOCK_MS;
      return { accepted: true, restarting: true, version };
    }
    if (status >= 400) {
      throw new BadGatewayException(
        status === 404 || status === 403
          ? `Portainer lehnt den Webhook ab (Status ${status}). Prüfe PORTAINER_WEBHOOK_URL.`
          : `Portainer hat mit Status ${status} geantwortet. Prüfe den Stack in Portainer.`,
      );
    }
    this.lockedUntil = now + UPDATE_LOCK_MS;
    return { accepted: true, restarting: false, version };
  }
}
