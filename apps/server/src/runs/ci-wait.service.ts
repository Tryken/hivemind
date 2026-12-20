import { ConflictException, ForbiddenException, Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { CI_WAIT_LIMIT_MINUTES, CI_WAIT_TAG, ticketKey, type RunnableRole } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, tickets } from '../db/schema';
import { checkCiAccess, GithubCiService, type CiActor } from '../github/github-ci.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueService } from './queue.service';
import { RunsService } from './runs.service';

export const CI_POLL_MS = 60_000;
const ROLE_NAME: Record<string, string> = { developer: 'Entwickler', reviewer: 'Reviewer', designer: 'Designer' };
const WAIT_ROLES = Object.keys(ROLE_NAME);
const OK_CONCLUSIONS = new Set(['success', 'neutral', 'skipped']);

interface Waiting {
  id: string;
  key: string;
  projectId: string;
  branch: string;
  sha: string;
  startedAt: Date;
  role: string;
  tags: string[];
}

/**
 * HIVE-167: `wait_for_ci`. The ticket gets the tag "Wartet auf CI" (state in the ticket row, survives restarts);
 * webhook events and a 60 s poll look at the checks of the SHA. Only when all are finished the tag goes and the
 * agent of the same role is queued exactly once (the claim is one atomic UPDATE). The queue (pause, limits) is untouched.
 */
@Injectable()
export class CiWaitService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('CiWait');
  private timer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly ci: GithubCiService,
    private readonly board: BoardService,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    if (this.config.env === 'test') return;
    this.timer = setInterval(() => void this.poll(), CI_POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The tool: remembers branch head and start time, sets the tag. The run ends by itself afterwards. */
  async start(actor: CiActor, branch: string): Promise<{ ok: true; note: string }> {
    checkCiAccess(actor, branch);
    if (!WAIT_ROLES.includes(actor.role)) throw new ForbiddenException('wait_for_ci ist für Entwickler, Reviewer und Designer');
    if (!actor.ticketKey) throw new ForbiddenException('wait_for_ci braucht ein Ticket');
    const head = (await this.ci.read(actor.projectId, `/commits/${encodeURIComponent(branch)}`)) as { sha?: string } | null;
    if (!head?.sha) throw new ConflictException(`Auf ${branch} gibt es noch keinen Commit auf GitHub. Pushe zuerst`);
    const { ticket } = await this.board.ticketByKey(actor.ticketKey);
    await this.db
      .update(tickets)
      .set({ ciBranch: branch, ciSha: head.sha, ciWaitStartedAt: new Date(), assignedRole: actor.role as RunnableRole })
      .where(eq(tickets.id, ticket.id));
    await this.board.setSystemTag(actor.ticketKey, CI_WAIT_TAG, true);
    return { ok: true, note: 'Warte auf CI. Beende den Lauf jetzt, du wirst nach dem Ergebnis neu gestartet.' };
  }

  /** Webhook event for a commit: only looks at tickets waiting for exactly this SHA. */
  async onSha(sha: string): Promise<void> {
    for (const w of (await this.waiting()).filter((x) => x.sha === sha)) await this.check(w);
  }

  /** Fallback every 60 s; complements the webhook, never replaces it. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const w of await this.waiting()) {
        try {
          await this.check(w);
        } catch (e) {
          this.log.warn(`CI check of ${w.key} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      this.polling = false;
    }
  }

  private async waiting(): Promise<Waiting[]> {
    const rows = await this.db
      .select({ t: tickets, key: projects.key })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(isNotNull(tickets.ciWaitStartedAt));
    return rows.map((r) => ({
      id: r.t.id,
      key: ticketKey(r.key, r.t.number),
      projectId: r.t.projectId,
      branch: r.t.ciBranch ?? '',
      sha: r.t.ciSha ?? '',
      startedAt: r.t.ciWaitStartedAt!,
      role: r.t.assignedRole ?? 'developer',
      tags: r.t.systemTags,
    }));
  }

  /**
   * Atomic: only the caller that clears the wait state continues; repeated events find nothing.
   * Also forgets the last hand-over commit for the loop brake (HIVE-159): a CI verdict is new information, so the
   * next hand-over of the same commit (e.g. after a flaky red run turned green) is not a loop.
   */
  private async claim(w: Waiting): Promise<boolean> {
    const rows = await this.db
      .update(tickets)
      .set({ ciWaitStartedAt: null, ciSha: null, ciBranch: null, lastHeadSha: null })
      .where(and(eq(tickets.id, w.id), eq(tickets.ciSha, w.sha), isNotNull(tickets.ciWaitStartedAt)))
      .returning({ id: tickets.id });
    return rows.length > 0;
  }

  private async check(w: Waiting): Promise<void> {
    // the tag was removed (ticket moved or answered): the wait is over without restart
    if (!w.tags.includes(CI_WAIT_TAG)) {
      await this.claim(w);
      return;
    }
    const author = { role: w.role as RunnableRole, name: ROLE_NAME[w.role] ?? 'Entwickler' };
    if (Date.now() - w.startedAt.getTime() > CI_WAIT_LIMIT_MINUTES * 60_000) {
      if (!(await this.claim(w))) return;
      await this.board.setSystemTag(w.key, CI_WAIT_TAG, false);
      await this.board.addComment(w.key, author, `CI-Wartezeit von ${CI_WAIT_LIMIT_MINUTES} Minuten abgelaufen, die Checks auf ${w.sha.slice(0, 7)} sind nicht fertig geworden. Ich starte keinen Agenten neu.`);
      await this.notifications.create('failed', `${w.key}: CI nach ${CI_WAIT_LIMIT_MINUTES} Minuten nicht fertig`, w.id);
      return;
    }
    const result = await this.evaluate(w);
    if (!result) return;
    // never restart while the agent of this ticket still runs; the next poll tries again
    const [open] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.ticketId, w.id), inArray(agentRuns.status, ['queued', 'running'])));
    if (open) return;
    if (!(await this.claim(w))) return;
    await this.board.setSystemTag(w.key, CI_WAIT_TAG, false);
    const short = w.sha.slice(0, 7);
    const body = result.failed.length
      ? `CI rot auf ${short} (${w.branch}). Fehlgeschlagen: ${result.failed.join(', ')}`
      : `CI grün auf ${short} (${w.branch}): alle ${result.total} Checks bestanden.`;
    await this.board.addComment(w.key, author, body, undefined, result.failed.length ? 'CI rot' : 'CI grün');
    const queued = await this.runs.enqueue(w.id, w.role as RunnableRole).catch((e: unknown) => {
      if (e instanceof ConflictException) return null;
      throw e;
    });
    if (queued) await this.queue.tick();
  }

  /** null = checks still running (or none yet); otherwise the verdict with the names of failed jobs. */
  private async evaluate(w: Waiting): Promise<{ total: number; failed: string[] } | null> {
    const checks = (await this.ci.read(w.projectId, `/commits/${w.sha}/check-runs?per_page=100`)) as {
      check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }>;
    } | null;
    const flows = (await this.ci.read(w.projectId, `/actions/runs?head_sha=${w.sha}&per_page=100`)) as {
      workflow_runs?: Array<{ status?: string }>;
    } | null;
    const list = checks?.check_runs ?? [];
    const wf = flows?.workflow_runs ?? [];
    if (list.length === 0 && wf.length === 0) return null;
    if (list.some((c) => c.status !== 'completed') || wf.some((r) => r.status !== 'completed')) return null;
    const failed = list.filter((c) => !OK_CONCLUSIONS.has(c.conclusion ?? '')).map((c) => c.name ?? 'unbekannt');
    return { total: list.length, failed };
  }
}
