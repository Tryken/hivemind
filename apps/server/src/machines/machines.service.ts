import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { AppUpdateResultSchema, MachineInfoSchema, type AppUpdateResult, type Machine, type MachineInfo, type PingResult } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { machines } from '../db/schema';
import { sha256 } from '../common/crypto';
import { EventsService } from '../events/events.service';
import { MachineHub } from './machine-hub';

type Row = typeof machines.$inferSelect;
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
  ) {}

  toMachine(row: Row): Machine {
    return {
      id: row.id,
      name: row.name,
      online: this.hub.isOnline(row.id),
      appVersion: row.appVersion,
      lastSeenAt: iso(row.lastSeenAt),
      revokedAt: iso(row.revokedAt),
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

  async rename(id: string, name: string): Promise<Machine> {
    const [row] = await this.db.update(machines).set({ name }).where(eq(machines.id, id)).returning();
    if (!row) throw new NotFoundException('Rechner nicht gefunden');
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
    const [row] = await this.db
      .update(machines)
      .set({ lastSeenAt: new Date(), ...(appVersion ? { appVersion } : {}) })
      .where(eq(machines.id, id))
      .returning();
    return row ? this.publish(row) : null;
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
    return AppUpdateResultSchema.parse(await this.hub.call(id, 'app.update', { requireAutoUpdate }, 5 * 60_000));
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
