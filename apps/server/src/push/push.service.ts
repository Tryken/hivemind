import { Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  DEFAULT_PUSH_PREFS,
  type PushPayload,
  type PushPrefs,
  type PushState,
  type PushSubscribeInput,
  type PushType,
} from '@ab/shared';
import { decrypt, encrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { appSettings } from '../db/schema';
import { encryptPayload, generateVapidKeys, vapidAuthorization, type VapidKeys } from './web-push';

export const PUSH_FETCH = Symbol('PUSH_FETCH');
const KEYS_SETTING = 'vapidKeysEnc';
const SUBS_SETTING = 'pushSubscriptions';
export const PUSH_TIMEOUT_MS = 10_000;
/** Limit messages are sent at most once per this window (no spam while the queue stays paused). */
export const LIMIT_DEBOUNCE_MS = 10 * 60_000;

interface StoredSub {
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: PushPrefs;
}

/** HIVE-104: Web Push. Keys and subscriptions live in app_settings (private key AES-GCM encrypted, never logged). */
@Injectable()
export class PushService implements OnModuleInit {
  private readonly log = new Logger('Push');
  private keys: VapidKeys | null = null;
  private lastLimit = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(PUSH_FETCH) private readonly fetcher: typeof fetch,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.vapid();
  }

  /** Serialises read-modify-write on the subscription list. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async vapid(): Promise<VapidKeys> {
    if (this.keys) return this.keys;
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, KEYS_SETTING));
    if (typeof row?.value === 'string') {
      try {
        this.keys = JSON.parse(decrypt(row.value, this.config.appSecret)) as VapidKeys;
        return this.keys;
      } catch {
        // APP_SECRET changed: the old keys are unusable, so are the subscriptions made with them
        await this.writeSubs([]);
      }
    }
    const keys = generateVapidKeys();
    const value = encrypt(JSON.stringify(keys), this.config.appSecret);
    await this.db
      .insert(appSettings)
      .values({ key: KEYS_SETTING, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    this.keys = keys;
    return keys;
  }

  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey;
  }

  private async readSubs(): Promise<StoredSub[]> {
    const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, SUBS_SETTING));
    return Array.isArray(row?.value) ? (row.value as StoredSub[]) : [];
  }

  private async writeSubs(subs: StoredSub[]): Promise<void> {
    await this.db
      .insert(appSettings)
      .values({ key: SUBS_SETTING, value: subs })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: subs } });
  }

  /** Creates the subscription of this device; a repeat call for the same endpoint updates the keys and keeps the switches. */
  subscribe(input: PushSubscribeInput): Promise<PushState> {
    return this.locked(async () => {
      const subs = await this.readSubs();
      const known = subs.find((s) => s.endpoint === input.endpoint);
      const prefs = known?.prefs ?? { ...DEFAULT_PUSH_PREFS };
      const next = { endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, prefs };
      await this.writeSubs(known ? subs.map((s) => (s === known ? next : s)) : [...subs, next]);
      return { subscribed: true, prefs };
    });
  }

  unsubscribe(endpoint: string): Promise<void> {
    return this.locked(async () => {
      const subs = await this.readSubs();
      if (subs.some((s) => s.endpoint === endpoint)) await this.writeSubs(subs.filter((s) => s.endpoint !== endpoint));
    });
  }

  async state(endpoint: string | undefined): Promise<PushState> {
    const sub = endpoint ? (await this.readSubs()).find((s) => s.endpoint === endpoint) : undefined;
    return { subscribed: !!sub, prefs: sub?.prefs ?? { ...DEFAULT_PUSH_PREFS } };
  }

  setPrefs(endpoint: string, prefs: PushPrefs): Promise<PushState> {
    return this.locked(async () => {
      const subs = await this.readSubs();
      if (!subs.some((s) => s.endpoint === endpoint)) throw new NotFoundException('Dieses Gerät ist nicht angemeldet');
      await this.writeSubs(subs.map((s) => (s.endpoint === endpoint ? { ...s, prefs } : s)));
      return { subscribed: true, prefs };
    });
  }

  /** Sends to every device that has this type switched on. Never throws; dead subscriptions (404/410) are removed. */
  async notify(type: PushType, payload: PushPayload): Promise<void> {
    try {
      if (type === 'limit') {
        const now = Date.now();
        if (now - this.lastLimit < LIMIT_DEBOUNCE_MS) return;
        this.lastLimit = now;
      }
      const targets = (await this.readSubs()).filter((s) => s.prefs[type]);
      if (!targets.length) return;
      const keys = await this.vapid();
      const body = Buffer.from(JSON.stringify(payload));
      const subject = this.config.publicUrl ?? 'mailto:admin@hivemind.local';
      const dead: string[] = [];
      await Promise.all(
        targets.map(async (s) => {
          try {
            const res = await this.fetcher(s.endpoint, {
              method: 'POST',
              headers: {
                Authorization: vapidAuthorization(s.endpoint, keys, subject),
                'Content-Encoding': 'aes128gcm',
                'Content-Type': 'application/octet-stream',
                TTL: '3600',
                Urgency: 'normal',
              },
              body: encryptPayload(body, s.p256dh, s.auth),
              signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
            });
            if (res.status === 404 || res.status === 410) dead.push(s.endpoint);
            else if (!res.ok) this.log.warn(`Push-Dienst antwortete mit ${res.status}`);
          } catch (e) {
            this.log.warn(`Push konnte nicht gesendet werden: ${e instanceof Error ? e.name : 'Fehler'}`);
          }
        }),
      );
      if (dead.length)
        await this.locked(async () => this.writeSubs((await this.readSubs()).filter((s) => !dead.includes(s.endpoint))));
    } catch (e) {
      this.log.error(`Push fehlgeschlagen: ${e instanceof Error ? e.name : 'Fehler'}`);
    }
  }
}
