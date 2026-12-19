import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  AgentConfigOverrideSchema,
  onceCommands,
  wantsImages,
  RunnableRoleSchema,
  RunStartSchema,
  SetWeeklyCapInputSchema,
  type SetWeeklyCapInput,
  type WeeklyCapScope,
  roleRunsOnServer,
  roleSlotAvailable,
  ticketBranch,
  type BoardEvent,
  type DailyBudgetAction,
  type QueueState,
  type RateWindows,
  type RunRole,
  type RunStart,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { appSettings, boardColumns, projects, serverSettings, tickets } from '../db/schema';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { adjustAgentTarget, BoardService, projectAgentTarget } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { MachineRpcError } from '../machines/machine-hub';
import { RunsService, type RunRow } from './runs.service';
import { chatPrompt, missingScreenshotsNote, runBudget, screenshotsFor, systemPrompt, systemPromptTemplate, taskPrompt } from './context';
import { ReferenceScreenshotsService } from './reference-screenshots.service';
import { ChatService } from './chat.service';
import { ServerRunnerService } from './server-runner.service';

export const IN_PROGRESS_COLUMN = 'In Arbeit';
/** HIVE-223: how long a machine may be offline before its running runs are given up and re-queued */
export const MACHINE_OFFLINE_GRACE_MS = 10 * 60_000;
export const QUEUE_CLOCK =Symbol('QUEUE_CLOCK');
export type Clock = () => number;
export type PauseReason = 'limit' | 'weekly' | 'budget' | 'daily' | 'update';

/** HIVE-65: baseline of the current day for the daily budget (persisted as JSON) */
interface DayState {
  day: string;
  base: number;
  allowance: number;
  override: 'off' | 'raise' | null;
  raisedBy: number | null;
}

/** HIVE-228: temporary weekly cap (`until_reset`): the value to fall back to and when (epoch ms of the weekly reset) */
interface CapOverride {
  previous: number | null;
  until: number;
}
const CAP_OVERRIDE_KEY = 'weekly_cap_override';

function parseCapOverride(raw: unknown): CapOverride | null {
  const v = raw as Partial<CapOverride> | null | undefined;
  return v && typeof v.until === 'number' && (v.previous === null || typeof v.previous === 'number') ? (v as CapOverride) : null;
}

function parseDay(raw: string | null | undefined): DayState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as DayState;
    return typeof v.day === 'string' && typeof v.base === 'number' && typeof v.allowance === 'number' ? v : null;
  } catch {
    return null;
  }
}

/**
 * F-13 queue. One pass ("tick") hands queued runs to their project's machine while the project is not
 * paused, its machine is online and its parallel limit allows. A 5h-limit report pauses all dispatching
 * until the reset time; then it resumes by itself.
 */
/** app_settings key of the last known rate windows */
const USAGE_KEY = 'usage_windows';

@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Queue');
  private pausedUntil: number | null = null;
  /** HIVE-16: pause for a server update has no end; it lasts until the restart (state is in memory) or resume. */
  private pausedForUpdate = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;
  private ticking: Promise<void> | null = null;
  private again = false;
  /** HIVE-65 */
  private windows: RateWindows = {};
  private usageNote: string | null = null;
  private limitKind: 'limit' | 'weekly' = 'limit';
  private budgetValue: number | null = null;
  private budgetLoaded = false;
  /** when known window values last arrived (epoch ms); windows are persisted in app_settings */
  private windowsAt: number | null = null;
  private windowsLoaded = false;
  private budgetNotified = false;
  private dailyEnabled = true;
  private day: DayState | null = null;
  private dailyNotified = false;
  private capOverride: CapOverride | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(QUEUE_CLOCK) private readonly now: Clock,
    private readonly runs: RunsService,
    private readonly machines: MachinesService,
    private readonly board: BoardService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
    private readonly serverRunner: ServerRunnerService,
    @Optional() private readonly screens?: ReferenceScreenshotsService,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((e) => void this.onEvent(e));
    this.timer = setInterval(() => void this.requeueLostMachines().then(() => this.watchdog()).then(() => this.tick()), 10_000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    if (this.timer) clearInterval(this.timer);
  }

  /** HIVE-223: machines that are offline, with the time they went away (epoch ms). */
  private readonly offlineSince = new Map<string, number>();

  /** HIVE-223: runs of machines that stayed offline longer than the grace period go back to the queue (F-33). */
  async requeueLostMachines(): Promise<void> {
    for (const [id, since] of [...this.offlineSince]) {
      if (this.now() - since < MACHINE_OFFLINE_GRACE_MS) continue;
      this.offlineSince.delete(id);
      await this.runs.requeueMachine(id);
    }
  }

  /** Last saved windows (survive a server restart until a machine reports fresh ones). */
  private async loadWindows(): Promise<void> {
    if (this.windowsLoaded) return;
    this.windowsLoaded = true;
    try {
      const [row] = await this.db.select().from(appSettings).where(eq(appSettings.key, USAGE_KEY));
      const saved = row?.value as { windows?: RateWindows; at?: number } | undefined;
      if (saved?.windows && !Object.keys(this.windows).length) {
        this.windows = saved.windows;
        this.windowsAt = saved.at ?? null;
      }
    } catch (e) {
      this.log.warn(`Gespeicherte Nutzungswerte nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async saveWindows(): Promise<void> {
    const value = { windows: this.windows, at: this.windowsAt };
    try {
      await this.db
        .insert(appSettings)
        .values({ key: USAGE_KEY, value })
        .onConflictDoUpdate({ target: appSettings.key, set: { value } });
    } catch (e) {
      this.log.warn(`Nutzungswerte nicht gespeichert: ${String(e)}`);
    }
  }

  async state(): Promise<QueueState> {
    await this.loadWindows();
    const queued = await this.runs.queued();
    const running = await this.runs.countAllRunning();
    const weeklyBudget = await this.weeklyBudget();
    await this.rollDay();
    const budget = this.budgetPausedUntil() ?? this.dailyPausedUntil();
    return {
      pausedUntil: this.pausedIso() ?? (budget === null ? null : new Date(budget).toISOString()),
      pausedReason: this.pausedReason(),
      running,
      queued: queued.length,
      windows: this.windows,
      windowsUpdatedAt: this.windowsAt === null ? null : new Date(this.windowsAt).toISOString(),
      usageNote: this.usageNote,
      weeklyBudget,
      daily: this.dailyView(),
    };
  }

  /** HIVE-65: the weekly cap agents may use (percent), null = no budget. Cached; loaded once from the settings. */
  async weeklyBudget(): Promise<number | null> {
    if (!this.budgetLoaded) {
      const [row] = await this.db
        .select({ v: serverSettings.weeklyBudget, e: serverSettings.dailyEnabled, d: serverSettings.dailyState })
        .from(serverSettings);
      this.budgetValue = row?.v ?? null;
      this.dailyEnabled = row?.e ?? true;
      this.day = parseDay(row?.d);
      try {
        const [o] = await this.db.select().from(appSettings).where(eq(appSettings.key, CAP_OVERRIDE_KEY));
        this.capOverride = parseCapOverride(o?.value);
      } catch (e) {
        this.log.warn(`Temporäre Wochenobergrenze nicht lesbar: ${String(e)}`);
      }
      this.budgetLoaded = true;
    }
    await this.expireCapOverride();
    return this.budgetValue;
  }

  /** HIVE-228: after the weekly reset an `until_reset` cap falls back to the value it replaced */
  private async expireCapOverride(): Promise<void> {
    const o = this.capOverride;
    if (!o || o.until > this.now()) return;
    this.capOverride = null;
    await this.saveCapOverride();
    await this.saveWeeklyBudget(o.previous);
    this.budgetValue = o.previous;
    this.day = null;
    await this.notifications.create(
      'limit',
      `Wochenobergrenze nach dem Wochen-Reset wieder auf ${o.previous === null ? 'aus' : `${o.previous} %`} (System)`,
      null,
    );
  }

  private async saveCapOverride(): Promise<void> {
    if (!this.capOverride) {
      await this.db.delete(appSettings).where(eq(appSettings.key, CAP_OVERRIDE_KEY));
      return;
    }
    const value = this.capOverride;
    await this.db
      .insert(appSettings)
      .values({ key: CAP_OVERRIDE_KEY, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value } });
  }

  private async saveWeeklyBudget(percent: number | null): Promise<void> {
    await this.db
      .insert(serverSettings)
      .values({ id: 1, weeklyBudget: percent })
      .onConflictDoUpdate({ target: serverSettings.id, set: { weeklyBudget: percent } });
  }

  /**
   * HIVE-228: sets the weekly cap (connector/orchestrator). `permanent` replaces the value; `until_reset` holds until the
   * weekly window resets, then the previous value applies again. A running agent is never stopped: lowering the cap below
   * the usage only pauses the queue. Last write wins; every change is noted in the history (actor, old → new, validity).
   */
  async setWeeklyCap(input: SetWeeklyCapInput, actor: string): Promise<{ previous: number | null; value: number; scope: WeeklyCapScope; until: string | null }> {
    const { value, scope } = SetWeeklyCapInputSchema.parse(input);
    const previous = await this.weeklyBudget();
    let until: number | null = null;
    if (scope === 'until_reset') {
      until = this.windows.seven_day?.resetsAt ?? null;
      if (until === null || until <= this.now()) throw new BadRequestException('Der nächste Wochen-Reset ist unbekannt; „until_reset“ ist nicht möglich');
      // chained until_reset changes keep the original value to fall back to
      this.capOverride = { previous: this.capOverride ? this.capOverride.previous : previous, until };
      await this.saveCapOverride();
    } else if (this.capOverride) {
      this.capOverride = null;
      await this.saveCapOverride();
    }
    await this.saveWeeklyBudget(value);
    this.budgetValue = value;
    this.day = null;
    const validity = until === null ? 'dauerhaft' : `bis zum Wochen-Reset (${new Date(until).toISOString()})`;
    await this.notifications.create(
      'limit',
      `Wochenobergrenze von ${previous === null ? 'aus' : `${previous} %`} auf ${value} % gesetzt, ${validity} (${actor}, ${new Date(this.now()).toISOString()})`,
      null,
    );
    await this.rollDay();
    await this.evaluateBudget();
    await this.publishState();
    await this.tick();
    return { previous, value, scope, until: until === null ? null : new Date(until).toISOString() };
  }

  private async persistDaily(): Promise<void> {
    const dailyState = this.day ? JSON.stringify(this.day) : null;
    await this.db
      .insert(serverSettings)
      .values({ id: 1, dailyEnabled: this.dailyEnabled, dailyState })
      .onConflictDoUpdate({ target: serverSettings.id, set: { dailyEnabled: this.dailyEnabled, dailyState } });
  }

  private localDay(): string {
    const d = new Date(this.now());
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  /** epoch ms of the next 00:00 local time */
  private nextMidnight(): number {
    const d = new Date(this.now());
    d.setHours(24, 0, 0, 0);
    return d.getTime();
  }

  /**
   * HIVE-65: at the first weekly value of a new day (or after the week turned over) the baseline and today's allowance
   * are fixed: (weekly cap − current total) ÷ days until the reset. Private use shrinks the allowance automatically.
   */
  private liveWeek() {
    const week = this.windows.seven_day;
    // stale: the week has turned over; HIVE-79: unknown utilization (null) cannot drive the budget
    return week && week.utilization !== null && (week.resetsAt === null || week.resetsAt > this.now())
      ? { utilization: week.utilization, resetsAt: week.resetsAt }
      : undefined;
  }

  private async rollDay(): Promise<void> {
    const week = this.liveWeek();
    if (this.budgetValue === null || !week) return;
    const today = this.localDay();
    if (this.day && this.day.day === today && week.utilization >= this.day.base) return;
    const left = week.resetsAt === null ? 7 : Math.max(1, Math.ceil((week.resetsAt - this.now()) / 86_400_000));
    const allowance = Math.max(0, (this.budgetValue - week.utilization) / left);
    this.day = { day: today, base: week.utilization, allowance, override: null, raisedBy: null };
    this.dailyNotified = false;
    await this.persistDaily();
  }

  /** epoch ms (next midnight) until which the daily budget holds agents back; null when off or not used up. */
  private dailyPausedUntil(): number | null {
    const d = this.day;
    const week = this.liveWeek();
    if (!this.dailyEnabled || this.budgetValue === null || !d || !week || d.override === 'off') return null;
    const allowance = d.allowance + Number(d.override === 'raise' ? d.raisedBy : 0);
    return week.utilization - d.base >= allowance ? this.nextMidnight() : null;
  }

  private dailyView(): QueueState['daily'] {
    const d = this.day;
    const week = this.liveWeek();
    if (this.budgetValue === null || !d || !week) return null;
    return {
      enabled: this.dailyEnabled,
      allowance: d.allowance,
      used: Math.max(0, week.utilization - d.base),
      base: d.base,
      override: d.override,
      raisedBy: d.raisedBy,
    };
  }

  /** HIVE-65: override of the daily budget. `today_off`/`raise` hold for today only; every change is noted in the history. */
  async dailyOverride(a: DailyBudgetAction): Promise<QueueState> {
    await this.weeklyBudget();
    await this.rollDay();
    const note = async (text: string) => this.notifications.create('limit', text, null);
    if (a.action === 'disable' || a.action === 'enable') {
      this.dailyEnabled = a.action === 'enable';
      await note(this.dailyEnabled ? 'Tagesbudget eingeschaltet' : 'Tagesbudget ausgeschaltet');
    } else if (this.day) {
      if (a.action === 'today_off') {
        this.day = { ...this.day, override: 'off', raisedBy: null };
        await note('Tagesbudget für heute ausgeschaltet');
      } else if (a.action === 'raise') {
        this.day = { ...this.day, override: 'raise', raisedBy: a.percent };
        await note(`Tagesbudget für heute um ${a.percent} % angehoben`);
      } else {
        this.day = { ...this.day, override: null, raisedBy: null };
        await note('Übersteuerung des Tagesbudgets zurückgenommen');
      }
    }
    await this.persistDaily();
    await this.evaluateBudget();
    await this.publishState();
    await this.tick();
    return this.state();
  }

  async setWeeklyBudget(percent: number | null): Promise<QueueState> {
    await this.saveWeeklyBudget(percent);
    if (this.capOverride) {
      this.capOverride = null; // HIVE-228: a change in the settings replaces a temporary cap
      await this.saveCapOverride();
    }
    this.budgetValue = percent;
    this.budgetLoaded = true;
    this.day = null; // a new cap changes today's allowance: recompute from the current level
    await this.rollDay();
    await this.evaluateBudget();
    await this.publishState();
    await this.tick();
    return this.state();
  }

  /** HIVE-65: remembers the latest rate windows reported by a machine and re-checks the weekly budget. */
  async reportWindows(next: RateWindows, note: string | null = null): Promise<void> {
    await this.loadWindows();
    const merged: RateWindows = { ...this.windows };
    let discarded: string | null = null;
    let known = false;
    for (const [k, w] of Object.entries(next) as [keyof RateWindows, NonNullable<RateWindows[keyof RateWindows]>][]) {
      const old = merged[k];
      // HIVE-227: the weekly value never drops before the reset; such a value is not credible and is dropped
      if (k === 'seven_day' && old && old.utilization != null && w.utilization !== null && w.utilization < old.utilization) {
        const live = old.resetsAt === null || old.resetsAt > this.now();
        const turned = w.resetsAt !== null && old.resetsAt !== null && w.resetsAt > old.resetsAt + 86_400_000;
        if (live && !turned) {
          discarded = `Wochenwert ${w.utilization} % verworfen, es gilt weiter ${old.utilization} %`;
          continue;
        }
      }
      if (w.utilization != null) known = true;
      // HIVE-79: an unknown value never overwrites a known one
      merged[k] = w.utilization === null && old?.utilization != null ? { utilization: old.utilization, resetsAt: w.resetsAt ?? old.resetsAt } : w;
    }
    // HIVE-87: only a known utilization clears the hint (rate_limit_events from runs carry null); a hint sets it
    if (known) this.windowsAt = this.now();
    const nextNote = discarded ?? (known ? null : note ?? this.usageNote);
    const noteChanged = nextNote !== this.usageNote;
    this.usageNote = nextNote;
    if (discarded && noteChanged) {
      this.log.warn(discarded);
      await this.notifications.create('limit', `Nutzungsabfrage unplausibel: ${discarded}`, null);
    }
    if (JSON.stringify(merged) === JSON.stringify(this.windows)) {
      // the values are the same, but "updated at" moved on
      if (known) await this.saveWindows();
      if (noteChanged || known) await this.publishState();
      return;
    }
    this.windows = merged;
    await this.saveWindows();
    await this.weeklyBudget();
    await this.rollDay();
    await this.evaluateBudget();
    await this.publishState();
  }

  /** epoch ms until which the weekly budget holds agents back; null when off or not reached. */
  private budgetPausedUntil(): number | null {
    const week = this.windows.seven_day;
    if (this.budgetValue === null || !week || week.utilization === null || week.utilization < this.budgetValue) return null;
    if (week.resetsAt !== null && week.resetsAt <= this.now()) return null; // stale: the week has turned over
    return week.resetsAt ?? this.now() + 60_000;
  }

  private async evaluateBudget(): Promise<void> {
    const active = this.budgetPausedUntil() !== null;
    if (active && !this.budgetNotified) {
      this.budgetNotified = true;
      await this.notifications.create('limit', `Wochenbudget für Agenten erreicht (${this.budgetValue} %), Warteschlange pausiert`, null);
    } else if (!active) this.budgetNotified = false;
    const daily = this.dailyPausedUntil() !== null;
    if (daily && !active && !this.dailyNotified) {
      this.dailyNotified = true;
      await this.notifications.create('limit', 'Tagesbudget erreicht, Warteschlange pausiert bis 00:00', null);
    }
  }

  /**
   * Stops handing out work; running agents are never stopped. `limit`: 5h window used up, `weekly`: weekly window
   * used up, until `until` (epoch ms). `update`: server update, `until: null` = no end.
   */
  async pause(until: number | null, reason: PauseReason): Promise<void> {
    if (reason === 'update') {
      if (this.pausedForUpdate) return;
      this.pausedForUpdate = true;
      await this.notifications.create('limit', 'Warteschlange pausiert für das Server-Update', null);
      await this.publishState();
      return;
    }
    const end = Math.max(until ?? 0, this.now() + 60_000);
    if (this.pausedUntil && this.pausedUntil >= end) return;
    this.pausedUntil = end;
    this.limitKind = reason === 'weekly' ? 'weekly' : 'limit';
    const at = new Date(end).toLocaleString('de-DE', {
      ...(reason === 'weekly' ? { weekday: 'short' as const } : {}),
      hour: '2-digit',
      minute: '2-digit',
    });
    await this.notifications.create(
      'limit',
      `${reason === 'weekly' ? 'Wochenlimit' : '5-Stunden-Limit'} erreicht, Warteschlange pausiert bis ${at}`,
      null,
    );
    await this.publishState();
  }

  /** HIVE-24: why a queued run does not start yet (same checks as a scheduling pass); null if not queued. */
  waitReason(run: RunRow, project: typeof projects.$inferSelect, running: number): string | null {
    return this.waitState(run, project, running)?.text ?? null;
  }

  /** HIVE-124: same checks as `waitReason`, but typed (type, sentence, optional end of the wait). */
  waitState(
    run: RunRow,
    project: typeof projects.$inferSelect,
    running: number,
  ): { type: 'limit_5h' | 'budget_daily' | 'machine_offline' | 'queued'; text: string; until: string | null } | null {
    if (run.status !== 'queued') return null;
    const at = (ms: number) => new Date(ms).toISOString();
    if (this.pausedForUpdate)
      return { type: 'queued', text: 'Warteschlange pausiert für das Server-Update', until: null };
    if (this.pausedUntil !== null && this.now() < this.pausedUntil)
      return {
        type: 'limit_5h',
        text: `${this.limitKind === 'weekly' ? 'Wochenlimit' : '5h-Limit'}, weiter um ${new Date(this.pausedUntil).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`,
        until: at(this.pausedUntil),
      };
    const weekly = this.budgetPausedUntil();
    if (weekly !== null)
      return { type: 'budget_daily', text: `Wochenbudget (${this.budgetValue} %) erreicht`, until: at(weekly) };
    const daily = this.dailyPausedUntil();
    if (daily !== null) return { type: 'budget_daily', text: 'Tagesbudget erreicht, weiter ab 00:00', until: at(daily) };
    const onServer = roleRunsOnServer(project.runLocation, project.agentConfig, run.role);
    if (!onServer && (!project.machineId || !project.repoPath))
      return { type: 'machine_offline', text: 'Kein Rechner oder Repo-Pfad im Projekt eingestellt', until: null };
    if (!onServer && !this.machines.hub.isOnline(project.machineId!))
      return { type: 'machine_offline', text: 'Rechner offline', until: null };
    const soon = { type: 'queued' as const, text: 'startet gleich', until: null };
    if (run.role === 'orchestrator') return soon;
    if (project.paused) return { type: 'queued', text: 'Projekt pausiert', until: null };
    const limit = projectAgentTarget(project, new Date(this.now())).count;
    if (running >= limit) return { type: 'queued', text: `Limit ${running}/${limit} erreicht`, until: null };
    return soon;
  }

  /** Lifts the update pause again (the trigger failed, the server keeps running). */
  async resumeFromUpdate(): Promise<void> {
    if (!this.pausedForUpdate) return;
    this.pausedForUpdate = false;
    await this.publishState();
    await this.tick();
  }

  /** HIVE-81: re-queues runs stuck on `waiting` without an open question (never throws). */
  async watchdog(): Promise<void> {
    try {
      const requeued = await this.runs.requeueStalledWaiting();
      for (const r of requeued) this.log.warn(`Lauf ${r.id} stand auf „wartet“ ohne Rückfrage, neu eingereiht`);
    } catch (err) {
      this.log.error(`Watchdog fehlgeschlagen: ${(err as Error).message}`);
    }
  }

  /** Runs one scheduling pass; concurrent calls are folded into one follow-up pass. */
  tick(): Promise<void> {
    if (this.ticking) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again);
    })().finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async pass(): Promise<void> {
    if (this.pausedForUpdate) return;
    if (this.pausedUntil !== null) {
      if (this.now() < this.pausedUntil) return;
      this.pausedUntil = null;
      await this.publishState();
    }
    await this.weeklyBudget();
    if (this.budgetPausedUntil() !== null) return;
    await this.rollDay();
    if (this.dailyPausedUntil() !== null) return;
    const running = new Map<string, number>();
    const nonReview = new Map<string, number>();
    const roleRunning = new Map<string, number>();
    const queued = await this.runs.queued();
    const waiting = new Map<string, number>();
    for (const r of queued) if (r.role !== 'orchestrator') waiting.set(r.projectId, (waiting.get(r.projectId) ?? 0) + 1);
    const limits = new Map<string, number>();
    for (const run of queued) {
      const [project] = await this.db.select().from(projects).where(eq(projects.id, run.projectId));
      if (!project) continue;
      // F-16: orchestrator and consultant of a "server" project run here; developers always run locally
      const onServer = roleRunsOnServer(project.runLocation, project.agentConfig, run.role);
      if (!onServer) {
        if (!project.machineId || !project.repoPath) continue;
        if (!this.machines.hub.isOnline(project.machineId)) continue;
      }
      // the chat answers right away: the orchestrator ignores the limit and the project pause
      if (run.role === 'orchestrator') {
        await this.dispatch(run, project, onServer);
        continue;
      }
      if (project.paused) continue; // a paused project still answers in the chat
      // HIVE-31: open predecessors hold the run back unless a human overrode the lock once
      const forced = !!run.ticketId && (await this.board.isForceStart(run.ticketId));
      if (run.ticketId && !forced && (await this.board.openBlockerKeys(run.ticketId)).length > 0) continue;
      // HIVE-226: a ticket in "In Arbeit"/"Review" that touches the same files holds the run back (same override)
      if (run.ticketId && !forced && (await this.board.fileLockKeys(run.ticketId)).length > 0) continue;
      const busy = running.get(project.id) ?? (await this.runs.countRunning(project.id));
      // HIVE-77: the current count may sit below max; running agents are never stopped, only fewer new ones start
      let limit = limits.get(project.id);
      if (limit === undefined) {
        limit = await this.agentLimit(project, waiting.get(project.id)!);
        limits.set(project.id, limit);
      }
      if (busy >= limit) continue;
      // HIVE-76: with a reserved review slot the other roles may use all slots but one
      const reserved = project.reserveReviewSlot && limit > 1 && run.role !== 'reviewer';
      if (reserved) {
        const others = nonReview.get(project.id) ?? (await this.runs.countRunningNonReview(project.id));
        nonReview.set(project.id, others);
        if (others >= limit - 1) continue;
      }
      // HIVE-209: reserved / maximum slots per agent role; the rest is the shared pool (column rank order)
      const slotRoles = this.slotRoles(project);
      if (Object.values(slotRoles).some((s) => s.reserved || s.max != null)) {
        const counts: Record<string, number> = {};
        for (const r of Object.keys(slotRoles)) {
          const key = `${project.id}:${r}`;
          const n = roleRunning.get(key) ?? (await this.runs.countRunningRole(project.id, r));
          roleRunning.set(key, n);
          counts[r] = n;
        }
        if (!roleSlotAvailable({ role: run.role, limit, running: counts, roles: slotRoles })) continue;
      }
      // HIVE-76: per-column limit (agents of this role at once)
      const colLimit = await this.columnLimit(run);
      if (colLimit !== null) {
        const key = `${project.id}:${run.role}`;
        const n = roleRunning.get(key) ?? (await this.runs.countRunningRole(project.id, run.role));
        roleRunning.set(key, n);
        if (n >= colLimit) continue;
      }
      if (await this.dispatch(run, project, onServer)) {
        running.set(project.id, busy + 1);
        const rk = `${project.id}:${run.role}`;
        if (roleRunning.has(rk)) roleRunning.set(rk, roleRunning.get(rk)! + 1);
        if (run.role !== 'reviewer' && nonReview.has(project.id)) nonReview.set(project.id, nonReview.get(project.id)! + 1);
        if (forced) await this.board.setForceStart(run.ticketId!, false);
      }
    }
  }

  /** HIVE-209: reserved/maximum slots of the ticket roles of a project (from its stored agent config) */
  private slotRoles(project: typeof projects.$inferSelect): Record<string, { reserved: number; max: number | null }> {
    const stored = (project.agentConfig ?? {}) as Record<string, { reservedSlots?: number; maxSlots?: number | null } | undefined>;
    const out: Record<string, { reserved: number; max: number | null }> = {};
    for (const r of ['consultant', 'developer', 'reviewer', 'designer'])
      out[r] = { reserved: stored[r]?.reservedSlots ?? 0, max: stored[r]?.maxSlots ?? null };
    return out;
  }

  /** HIVE-76: agent limit of the column the run's ticket sits in; null = none */
  private async columnLimit(run: RunRow): Promise<number | null> {
    if (!run.ticketId) return null;
    const [row] = await this.db
      .select({ limit: boardColumns.agentLimit })
      .from(boardColumns)
      .where(eq(boardColumns.id, sql`(select ${tickets.columnId} from ${tickets} where ${tickets.id} = ${run.ticketId})`));
    return row?.limit ?? null;
  }

  /** HIVE-77: current agent count; with a daily budget it steps towards min/max (one step per window). */
  private async agentLimit(project: typeof projects.$inferSelect, waiting: number): Promise<number> {
    const at = new Date(this.now());
    if (!project.dailyTokenBudget || project.overrideParallelAgents !== null) return adjustAgentTarget(project, at, 0, waiting).count;
    const midnight = new Date(at);
    midnight.setHours(0, 0, 0, 0);
    return adjustAgentTarget(project, at, await this.runs.tokensSince(project.id, midnight), waiting).count;
  }

  private async dispatch(run: RunRow, project: typeof projects.$inferSelect, onServer = false): Promise<boolean> {
    const payload = await this.payload(run, project, onServer ? this.serverRunner.workDir : project.repoPath);
    const claimed = await this.runs.claim(run.id, onServer ? null : project.machineId!);
    if (!claimed) return false;
    try {
      if (onServer) await this.serverRunner.start(payload);
      else await this.machines.hub.call(project.machineId!, 'run.start', payload, 15_000);
      if (run.role === 'developer') await this.markInProgress(run);
      return true;
    } catch (e) {
      const rpc = e instanceof MachineRpcError ? e : null;
      if (rpc && rpc.code !== 'remote_error') {
        await this.runs.setStatus(run.id, 'queued'); // machine flaky: try again later
        return false;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.log.warn(`run ${run.id} could not start: ${message}`);
      await this.runs.setStatus(run.id, 'failed', message);
      await this.notifications.create('failed', `Agent konnte nicht starten: ${message}`, run.ticketId);
      return false;
    }
  }

  /** A started developer run puts its ticket into "In Arbeit" (if the board has that column and it is not there yet). */
  private async markInProgress(run: RunRow): Promise<void> {
    const col = await this.board.columnByName(run.projectId, IN_PROGRESS_COLUMN);
    if (!col) return;
    const key = await this.runs.ticketKeyOf(run);
    const { ticket } = await this.board.ticketByKey(key);
    if (ticket.columnId !== col.id) await this.board.moveTicket(key, { columnId: col.id, position: 0 });
  }

  /** HIVE-38: the app merges default < agents.yaml < project itself; it gets the raw project override and the prompt template. */
  private fileMerge(project: typeof projects.$inferSelect, role: RunRole, ticketBranchName?: string) {
    const projectConfig = AgentConfigOverrideSchema.safeParse(project.agentConfig ?? {});
    return {
      projectConfig: projectConfig.success ? projectConfig.data : {},
      systemPromptTemplate: systemPromptTemplate(role, ticketBranchName),
    };
  }

  private async payload(run: RunRow, project: typeof projects.$inferSelect, repoPath: string | null): Promise<RunStart> {
    if (run.role === 'orchestrator') {
      const config = await this.runs.configFor(project.id);
      return RunStartSchema.parse({
        runId: run.id,
        role: 'orchestrator',
        ticketKey: '',
        config: config.orchestrator,
        baseBranch: config.baseBranch,
        branch: '',
        repoPath,
        // HIVE-210: server-wide prompt first, then the project's own rules; the tool list is fixed in ORCHESTRATOR_PROMPT
        systemPrompt: systemPrompt(
          'orchestrator',
          [await this.runs.orchestratorPrompt(), config.orchestrator.prompt].filter((s) => s.trim()).join('\n'),
        ),
        ...this.fileMerge(project, 'orchestrator'),
        prompt: chatPrompt({
          projectName: project.name,
          projectDoc: project.projectDoc,
          board: await this.board.board(project.key),
          messages: await this.chat.recent(12),
        }),
      });
    }
    const role = RunnableRoleSchema.parse(run.role);
    const key = await this.runs.ticketKeyOf(run);
    const detail = await this.board.ticketDetail(key);
    const config = await this.runs.configFor(project.id);
    const branch = ticketBranch(key, detail.ticket.title);
    // HIVE-222: a grant used by a run that failed or was stopped is not used up
    const usedBy = detail.comments.map((c) => (c.answers as Record<string, unknown> | null)?.usedBy).filter((x): x is string => typeof x === 'string');
    const lost = await this.runs.lostRunIds(usedBy);
    const once = onceCommands(detail.comments, run.id, lost);
    // HIVE-90: this run uses up the "Nur dieses Mal" grants; later runs of the ticket do not get them
    if (once.length) await this.board.consumeOnceGrants(key, run.id, lost);
    // HIVE-256: designer only; a missing reference never stops the run, the comment says so
    const names = screenshotsFor(role, detail.ticket.description);
    const shots = names.length && this.screens ? await this.screens.forNames(project.id, config.baseBranch, names) : null;
    const note = shots?.missing.length ? missingScreenshotsNote(shots.missing) : '';
    if (note) await this.board.addComment(key, { role: 'designer', name: 'Designer' }, note).catch(() => undefined);
    return RunStartSchema.parse({
      runId: run.id,
      role,
      ticketKey: key,
      ...(shots?.images.length ? { images: shots.images } : {}),
      // HIVE-63: "Nur dieses Mal" approvals of this ticket count for the run that follows the answer
      // HIVE-29: the model chosen at enqueue time (story point tiers) wins over the role default
      config: {
        ...config[role],
        model: run.model,
        commands: [...config[role].commands, ...once],
      },
      onceCommands: once,
      viewImages: wantsImages(detail.ticket.tags, detail.comments),
      baseBranch: config.baseBranch,
      branch,
      repoPath,
      budget: runBudget(config[role].maxTokensPerTicket, detail.ticket.storyPoints, detail.comments, role),
      ...this.fileMerge(project, role, role === 'developer' || role === 'designer' ? branch : undefined),
      systemPrompt: systemPrompt(role, config[role].prompt, {
        baseBranch: config.baseBranch,
        ticketBranch: role === 'developer' || role === 'designer' ? branch : undefined,
      }),
      prompt:
        taskPrompt({
          projectName: project.name,
          projectDoc: project.projectDoc,
          ticketKey: key,
          title: detail.ticket.title,
          description: detail.ticket.description,
          storyPoints: detail.ticket.storyPoints,
          type: detail.ticket.type,
          comments: detail.comments,
          baseBranch: config.baseBranch,
        }) + (note ? `\n\n# Screenshots\n${note}` : ''),
    });
  }

  /**
   * A finished run may have moved its ticket into another role's column while it was still running
   * (consultant → "Bereit"); the trigger was skipped then, so queue the next role now.
   */
  async handOver(run: RunRow): Promise<void> {
    if (!run.ticketId) return;
    const [ticket] = await this.db.select().from(tickets).where(eq(tickets.id, run.ticketId));
    // HIVE-167: a ticket waiting for CI is restarted by the CI watcher, not by the hand-over
    if (ticket!.ciWaitStartedAt) return;
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, ticket!.columnId));
    const role = RunnableRoleSchema.safeParse(col?.triggerRole);
    if (role.success && role.data !== run.role)
      await this.runs.enqueue(run.ticketId, role.data).catch((err: unknown) => {
        if (!(err instanceof ConflictException)) throw err;
      });
  }

  private async onEvent(e: BoardEvent): Promise<void> {
    if (e.name === 'ticket.entered') {
      const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, e.data.columnId));
      if (col?.kind === 'backlog') return; // HIVE-131: drafts never start an agent
      const role = RunnableRoleSchema.safeParse(col?.triggerRole);
      if (!role.success) {
        await this.tick(); // HIVE-226: a ticket that left "In Arbeit"/"Review" may free a file lock
        return;
      }
      // the event is handled asynchronously: a ticket that was moved on in the meantime must not start a stale run
      const [current] = await this.db.select().from(tickets).where(eq(tickets.id, e.data.ticketId));
      if (!current || current.columnId !== e.data.columnId || current.archivedAt) return;
      // HIVE-39: an umbrella ticket in a developer column simply starts nobody
      const queued = await this.runs.enqueue(e.data.ticketId, role.data).catch((err: unknown) => {
        if (err instanceof ConflictException) return null;
        throw err;
      });
      if (queued) await this.tick();
    } else if (e.name === 'machine.upserted') {
      // HIVE-223: a short drop must not stop its runs; they keep running on the machine, which reports
      // their result after reconnecting. Only after the grace period they go back to the queue.
      if (e.data.online) this.offlineSince.delete(e.data.id);
      else if (!this.offlineSince.has(e.data.id)) this.offlineSince.set(e.data.id, this.now());
      await this.tick();
    } else if (e.name === 'runs.cancel') {
      for (const r of e.data.runs) {
        if (r.machineId === null) this.serverRunner.stop(r.id);
        else await this.machines.hub.call(r.machineId, 'run.stop', { runId: r.id }, 5_000).catch(() => undefined);
      }
    } else if (e.name === 'project.upserted') {
      await this.tick();
    } else if (e.name === 'ticket.deleted' || (e.name === 'ticket.upserted' && e.data.doneAt)) {
      // HIVE-31: a predecessor finished or vanished; waiting tickets may be free now
      await this.tick();
    }
  }

  private pausedReason(): PauseReason | null {
    if (this.pausedForUpdate) return 'update';
    if (this.pausedUntil !== null) return this.limitKind;
    if (this.budgetPausedUntil() !== null) return 'budget';
    return this.dailyPausedUntil() !== null ? 'daily' : null;
  }

  private pausedIso(): string | null {
    return this.pausedUntil === null ? null : new Date(this.pausedUntil).toISOString();
  }

  private async publishState(): Promise<void> {
    this.events.emit({ name: 'queue.changed', data: await this.state() });
  }
}
