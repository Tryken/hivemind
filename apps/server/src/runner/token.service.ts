import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { ClaudeTokenStatus } from '@ab/shared';
import { decrypt, encrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { projects, serverSettings } from '../db/schema';
import { EventsService } from '../events/events.service';
import { toProject } from '../board/board.service';

/** Thrown when the stored token cannot be used. The message never contains the token or the ciphertext. */
export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

/**
 * F-16: the Claude token (`claude setup-token`) for server runs. Stored only encrypted (AES-GCM, key from
 * APP_SECRET). The clear text exists in memory for the time of one run; no API ever returns it.
 */
@Injectable()
export class TokenService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly events: EventsService,
  ) {}

  private readonly listeners: Array<() => void> = [];

  /** HIVE-36: called after the token was set or deleted (machines push the change to connected apps). */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  /** HIVE-36: clear text for the tunnel push, or null when none is stored or it cannot be decrypted. */
  async revealOrNull(): Promise<string | null> {
    try {
      return await this.reveal();
    } catch {
      return null;
    }
  }

  async status(): Promise<ClaudeTokenStatus> {
    const [row] = await this.db.select().from(serverSettings);
    return { present: !!row?.claudeTokenEnc, updatedAt: row?.claudeTokenUpdatedAt?.toISOString() ?? null };
  }

  async set(token: string): Promise<ClaudeTokenStatus> {
    const values = { claudeTokenEnc: encrypt(token, this.config.appSecret), claudeTokenUpdatedAt: new Date() };
    await this.db
      .insert(serverSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: serverSettings.id, set: values });
    this.changed();
    return this.status();
  }

  /** Deletes the token; projects that relied on the server runner fall back to the local machine. */
  async clear(): Promise<ClaudeTokenStatus> {
    await this.db.update(serverSettings).set({ claudeTokenEnc: null, claudeTokenUpdatedAt: null });
    const reset = await this.db
      .update(projects)
      .set({ runLocation: 'local' })
      .where(eq(projects.runLocation, 'server'))
      .returning();
    for (const p of reset) this.events.emit({ name: 'project.upserted', data: toProject(p) });
    this.changed();
    return this.status();
  }

  /** Clear text for one run. Fails with a plain message when missing or not decryptable (e.g. wrong APP_SECRET). */
  async reveal(): Promise<string> {
    const [row] = await this.db.select().from(serverSettings);
    if (!row?.claudeTokenEnc) throw new TokenError('Kein Claude-Token auf dem Server hinterlegt');
    try {
      return decrypt(row.claudeTokenEnc, this.config.appSecret);
    } catch {
      // deliberately no cause: the original error must not travel further
      throw new TokenError('Der gespeicherte Claude-Token ist nicht lesbar (APP_SECRET geändert?). Token neu hinterlegen');
    }
  }
}
