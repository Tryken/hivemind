import { ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import {
  AppUpdateResultSchema,
  LOW_DISK_BYTES,
  MachineCleanupResponseSchema,
  MachineHealthSchema,
  MachineInfoSchema,
  MachineLogPushSchema,
  MachineSettingsResultSchema,
  SetMachineSettingsSchema,
  type MachineSettingsResult,
  type SetMachineSettings,
  MACHINE_LOG_MAX_BYTES,
  type StoredMachineLog,
  type AppUpdateResult,
  type Machine,
  type MachineCleanupResponse,
  type MachineHealth,
  type MachineInfo,
  type PingResult,
  type UpdateMachineInput,
} from '@ab/shared';
import { TokenService } from '../runner/token.service';
import { DB, type Db } from '../db/db';
import { machineLogs, machines } from '../db/schema';
import { sha256 } from '../common/crypto';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MachineHub } from './machine-hub';

type Row = typeof machines.$inferSelect;
export const TOUCH_INTERVAL_MS = 60_000;
/** HIVE-190: a machine that stays offline this long after an update gets an inbox entry. */
export const OFFLINE_ALERT_MS = 10 * 60_000;
/** HIVE-190: how long after an update trigger / last sighting a disconnect counts as "after the update". */
export const OFFLINE_WATCH_WINDOW_MS = 30 * 60_000;
/** HIVE-232: heartbeat age after which a machine counts as unexpectedly offline */
export const STALE_CHECK_MS = 60_000;
const STALE_GRACE_MS = 2 * 60 * 60_000;
export const staleThresholdMs = (env = process.env.MACHINE_STALE_MINUTES): number => {
  const n = Number(env);
  return (Number.isFinite(n) && n > 0 ? n : 15) * 60_000;
};
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Handles a request the machine sends to the server (board tools, run results). Registered by the runs module. */
export type MachineRequestHandler = (machineId: string, method: string, params: unknown) => Promise<unknown>;

@Injectable()
export class MachinesService {
  readonly hub = new MachineHub();
  private requestHandler: MachineRequestHandler | null = null;

  onRequest(handler: MachineRequestHandler): void {
    this.requestHandler = handler;
  }

  private readonly handlers = new Map<string, MachineRequestHandler>();

  /** HIVE-33: handlers for single methods that are not tied to a run (e.g. `design.sync`). */
  registerHandler(method: string, handler: (machineId: string, params: unknown) => Promise<unknown>): void {
    this.handlers.set(method, (machineId, _method, params) => handler(machineId, params));
  }

  handleRequest(machineId: string, method: string, params: unknown): Promise<unknown> {
    const own = this.handlers.get(method);
    if (own) return own(machineId, method, params);
    if (!this.requestHandler) return Promise.reject(new Error('Server nimmt noch keine Anfragen an'));
    return this.requestHandler(machineId, method, params);
  }

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    private readonly tokens: TokenService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {
    // HIVE-36: a changed or deleted server token reaches running apps without restart
    this.tokens.onChange(() => void this.pushTokenToAll());
    // HIVE-129: the app reports its health at connect, periodically and after a tidy-up
    this.registerHandler('machine.health.report', async (machineId, params) => {
      await this.storeHealth(machineId, MachineHealthSchema.parse(params));
      return { ok: true };
    });
    // HIVE-155: log lines the app pushes (only if "Protokoll an den Server senden" is on there)
    this.registerHandler('machine.log.push', async (machineId, params) => {
      await this.appendLog(machineId, MachineLogPushSchema.parse(params).lines);
      return { ok: true };
    });
  }

  onApplicationBootstrap(): void {
    void this.watchAfterRestart().catch(() => undefined);
    const t = setInterval(() => void this.checkStale().catch(() => undefined), STALE_CHECK_MS);
    t.unref();
  }

  private readonly staleReported = new Map<string, number>();

  /**
   * HIVE-232: a machine without heartbeat for longer than the threshold (env MACHINE_STALE_MINUTES, default 15)
   * gets one inbox entry per outage. Only machines last seen within the grace window are reported, so old
   * machines that were switched off long ago stay quiet (also after a server restart).
   */
  async checkStale(now = Date.now(), thresholdMs = staleThresholdMs()): Promise<number> {
    const rows = await this.db.select().from(machines);
    let reported = 0;
    for (const r of rows) {
      if (r.revokedAt || !r.lastSeenAt || this.hub.isOnline(r.id)) continue;
      const age = now - r.lastSeenAt.getTime();
      if (age < thresholdMs || age > thresholdMs + STALE_GRACE_MS) continue;
      if (this.staleReported.get(r.id) === r.lastSeenAt.getTime()) continue;
      this.staleReported.set(r.id, r.lastSeenAt.getTime());
      await this.notifications
        ?.create('offline', `${r.name} ist seit über ${Math.round(thresholdMs / 60_000)} Minuten ohne Verbindung`, null, 'failed')
        .catch(() => undefined);
      reported++;
    }
    return reported;
  }

  /** HIVE-129: saves the report; a drop below 10 GB free (not already low) adds one inbox entry. */
  async storeHealth(id: string, health: MachineHealth): Promise<Machine | null> {
    const [before] = await this.db.select().from(machines).where(eq(machines.id, id));
    if (!before) return null;
    const [row] = await this.db.update(machines).set({ health }).where(eq(machines.id, id)).returning();
    const wasLow = before.health ? before.health.disk.freeBytes < LOW_DISK_BYTES : false;
    if (health.disk.freeBytes < LOW_DISK_BYTES && !wasLow) {
      const gb = (health.disk.freeBytes / 1024 ** 3).toFixed(1).replace('.', ',');
      await this.notifications
        ?.create('failed', `${before.name}: nur noch ${gb} GB frei`, null)
        .catch(() => undefined);
    }
    return row ? this.publish(row) : null;
  }

  /** HIVE-129: "Jetzt aufräumen"; the app refuses while an agent runs. */
  async cleanup(id: string): Promise<MachineCleanupResponse> {
    await this.get(id);
    const r = MachineCleanupResponseSchema.parse(await this.hub.call(id, 'machine.cleanup', undefined, 10 * 60_000));
    if (r.health) await this.storeHealth(id, r.health);
    return r;
  }

  /**
   * HIVE-36: the Claude token for one machine row, or null. Only registered (row exists), not revoked and
   * explicitly enabled machines get it; "no token on the server" also yields null (app stays in login mode).
   */
  async tokenFor(row: Pick<Row, 'revokedAt' | 'claudeTokenEnabled'>): Promise<string | null> {
    if (row.revokedAt || !row.claudeTokenEnabled) return null;
    return this.tokens.revealOrNull();
  }

  /** Sends the token (or `null` = discard) over the open tunnel. Failures are swallowed; the value is never logged. */
  async pushToken(id: string): Promise<void> {
    if (!this.hub.isOnline(id)) return;
    const [row] = await this.db.select().from(machines).where(eq(machines.id, id));
    if (!row) return;
    const token = await this.tokenFor(row);
    try {
      await this.hub.call(id, 'claude.token', { token });
    } catch {
      // offline meanwhile or an older app that doesn't know the method: nothing to do
    }
  }

  async pushTokenToAll(): Promise<void> {
    const rows = await this.db.select().from(machines);
    await Promise.all(rows.filter((r) => this.hub.isOnline(r.id)).map((r) => this.pushToken(r.id)));
  }

  toMachine(row: Row): Machine {
    return {
      id: row.id,
      name: row.name,
      online: this.hub.isOnline(row.id),
      appVersion: row.appVersion,
      lastSeenAt: iso(row.lastSeenAt),
      revokedAt: iso(row.revokedAt),
      claudeTokenEnabled: row.claudeTokenEnabled,
      health: row.health ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(): Promise<Machine[]> {
    const rows = await this.db.select().from(machines).orderBy(asc(machines.createdAt));
    return rows.map((r) => this.toMachine(r));
  }

  async register(name: string, token: string): Promise<Machine> {
    const [row] = await this.db
      .insert(machines)
      .values({ name, tokenHash: sha256(token) })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ConflictException('Dieses Token ist schon einem Rechner zugeordnet');
    return this.publish(row);
  }

  /** Rename and/or switch token distribution; a changed switch is pushed to the app right away. */
  async update(id: string, input: UpdateMachineInput): Promise<Machine> {
    const set: Partial<Pick<Row, 'name' | 'claudeTokenEnabled'>> = {};
    if (input.name !== undefined) set.name = input.name;
    if (input.claudeTokenEnabled !== undefined) set.claudeTokenEnabled = input.claudeTokenEnabled;
    const [row] = await this.db.update(machines).set(set).where(eq(machines.id, id)).returning();
    if (!row) throw new NotFoundException('Rechner nicht gefunden');
    if (input.claudeTokenEnabled !== undefined) void this.pushToken(id);
    return this.publish(row);
  }

  /** Revoked machines are kept for history but can never connect again. */
  async revoke(id: string): Promise<Machine> {
    const [row] = await this.db.update(machines).set({ revokedAt: new Date() }).where(eq(machines.id, id)).returning();
    if (!row) throw new NotFoundException('Rechner nicht gefunden');
    this.hub.kick(id);
    return this.publish(row);
  }

  /** Token from the tunnel's Authorization header → active machine, or null. Lookup by hash only. */
  async authenticate(token: string | undefined): Promise<Row | null> {
    if (!token) return null;
    const [row] = await this.db
      .select()
      .from(machines)
      .where(eq(machines.tokenHash, sha256(token)));
    return row && !row.revokedAt ? row : null;
  }

  async touch(id: string, appVersion?: string): Promise<Machine | null> {
    this.lastTouch.set(id, Date.now());
    const [row] = await this.db
      .update(machines)
      .set({ lastSeenAt: new Date(), ...(appVersion ? { appVersion } : {}) })
      .where(eq(machines.id, id))
      .returning();
    return row ? this.publish(row) : null;
  }

  private readonly lastTouch = new Map<string, number>();

  /** HIVE-83: activity on the tunnel refreshes `lastSeenAt`, but writes to the DB at most once per interval. */
  async touchThrottled(id: string, now = Date.now()): Promise<void> {
    const last = this.lastTouch.get(id);
    if (last !== undefined && now - last < TOUCH_INTERVAL_MS) return;
    await this.touch(id);
  }

  async ping(id: string): Promise<PingResult> {
    await this.get(id);
    const start = performance.now();
    await this.hub.call(id, 'ping');
    return { roundTripMs: Math.round(performance.now() - start) };
  }

  /**
   * HIVE-49: asks the app to update now (silent install, restart). It refuses while agents run; with
   * `requireAutoUpdate` (connector) also unless auto-update is switched on in the app.
   */
  async updateApp(id: string, requireAutoUpdate = true): Promise<AppUpdateResult> {
    await this.get(id);
    const r = AppUpdateResultSchema.parse(await this.hub.call(id, 'app.update', { requireAutoUpdate }, 5 * 60_000));
    if (r.result === 'installing') this.updatingUntil.set(id, Date.now() + OFFLINE_WATCH_WINDOW_MS);
    return r;
  }

  private readonly updatingUntil = new Map<string, number>();
  private readonly offlineTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** HIVE-190: the machine connected again: the offline watch ends. */
  onConnected(id: string): void {
    this.updatingUntil.delete(id);
    this.clearOfflineTimer(id);
  }

  /** HIVE-190: the link dropped; within the update window a watch starts that reports a long outage. */
  onDisconnected(id: string, now = Date.now()): void {
    if ((this.updatingUntil.get(id) ?? 0) < now) return;
    this.armOfflineWatch(id);
  }

  /** HIVE-190: after a server restart (update) machines seen shortly before and not back yet get a watch too. */
  async watchAfterRestart(now = Date.now()): Promise<void> {
    const rows = await this.db.select().from(machines);
    for (const r of rows) {
      if (r.revokedAt || this.hub.isOnline(r.id) || !r.lastSeenAt) continue;
      if (now - r.lastSeenAt.getTime() <= OFFLINE_WATCH_WINDOW_MS) this.armOfflineWatch(r.id);
    }
  }

  private clearOfflineTimer(id: string): void {
    const t = this.offlineTimers.get(id);
    if (t) clearTimeout(t);
    this.offlineTimers.delete(id);
  }

  private armOfflineWatch(id: string): void {
    this.clearOfflineTimer(id);
    const t = setTimeout(() => {
      this.offlineTimers.delete(id);
      void this.reportOffline(id);
    }, OFFLINE_ALERT_MS);
    t.unref();
    this.offlineTimers.set(id, t);
  }

  /** One inbox entry per outage; nothing if the machine is back or was revoked meanwhile. */
  async reportOffline(id: string): Promise<void> {
    if (this.hub.isOnline(id)) return;
    const [row] = await this.db.select().from(machines).where(eq(machines.id, id));
    if (!row || row.revokedAt) return;
    this.updatingUntil.delete(id);
    await this.notifications
      ?.create('offline', `${row.name} ist nach dem Update seit ${OFFLINE_ALERT_MS / 60_000} Minuten offline`, null, 'failed')
      .catch(() => undefined);
  }

  /**
   * HIVE-155: appends pushed log entries; keeps at most 10 MB per machine, oldest entries out first.
   * Entries are already masked by the app.
   */
  async appendLog(id: string, lines: string[]): Promise<void> {
    if (!lines.length) return;
    const [row] = await this.db.select().from(machineLogs).where(eq(machineLogs.machineId, id));
    let text = (row?.text ? `${row.text}\n` : '') + lines.join('\n');
    if (Buffer.byteLength(text) > MACHINE_LOG_MAX_BYTES) {
      const tail = Buffer.from(text).subarray(-MACHINE_LOG_MAX_BYTES).toString('utf8');
      // cut at the first complete entry (entries start with a timestamp, continuation lines with spaces)
      const m = /\n(?=\d{4}-\d\d-\d\dT)/.exec(tail);
      text = m ? tail.slice(m.index + 1) : tail;
    }
    await this.db
      .insert(machineLogs)
      .values({ machineId: id, text, updatedAt: new Date() })
      .onConflictDoUpdate({ target: machineLogs.machineId, set: { text, updatedAt: new Date() } });
  }

  /** HIVE-155: the stored log (last `limit` entries), also while the machine is offline. */
  async storedLog(id: string, limit = 200): Promise<StoredMachineLog> {
    await this.get(id);
    const [row] = await this.db.select().from(machineLogs).where(eq(machineLogs.machineId, id));
    if (!row) return { lines: [], updatedAt: null };
    const entries: string[] = [];
    for (const l of row.text.split('\n')) {
      if (l.startsWith('  ') && entries.length) entries[entries.length - 1] += `\n${l}`;
      else if (l) entries.push(l);
    }
    return { lines: entries.slice(-limit), updatedAt: row.updatedAt.toISOString() };
  }

  /**
   * HIVE-249: sets log-to-server and/or autostart on exactly this machine (the call goes through its own tunnel only).
   * Every actual change gets one history (inbox) entry: actor, machine, old → new.
   */
  async setSettings(id: string, input: SetMachineSettings, actor: string): Promise<MachineSettingsResult> {
    const wanted = SetMachineSettingsSchema.parse(input);
    const row = await this.get(id);
    if (row.revokedAt) throw new NotFoundException('Rechner nicht gefunden');
    const before = MachineInfoSchema.parse(await this.hub.call(id, 'machine.info')).settings;
    const result = MachineSettingsResultSchema.parse(await this.hub.call(id, 'machine.settings', wanted));
    const labels = { logToServer: 'Protokoll an den Server senden', autostart: 'Autostart' } as const;
    for (const key of ['logToServer', 'autostart'] as const) {
      if (wanted[key] === undefined) continue;
      const old = before?.[key];
      if (old === result[key]) continue;
      const f = (v: boolean | undefined) => (v === undefined ? 'unbekannt' : v ? 'an' : 'aus');
      await this.notifications
        ?.create('ready', `${row.name}: ${labels[key]} von ${f(old)} auf ${f(result[key])} gestellt (${actor}, ${new Date().toISOString()})`, null)
        .catch(() => undefined);
    }
    return result;
  }

  async info(id: string): Promise<MachineInfo> {
    await this.get(id);
    return MachineInfoSchema.parse(await this.hub.call(id, 'machine.info'));
  }

  private async get(id: string): Promise<Row> {
    const [row] = await this.db.select().from(machines).where(eq(machines.id, id));
    if (!row) throw new NotFoundException('Rechner nicht gefunden');
    return row;
  }

  private publish(row: Row): Machine {
    const m = this.toMachine(row);
    this.events.emit({ name: 'machine.upserted', data: m });
    return m;
  }
}
