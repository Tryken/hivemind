import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { isDoneColumn, openBlockers, type Situation, type Ticket } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { DB, type Db } from '../db/db';
import { agentRuns, boardColumns, comments, projects, runActivity, tickets } from '../db/schema';
import { GithubCiService } from '../github/github-ci.service';
import { MachinesService } from '../machines/machines.service';
import { QueueService } from '../runs/queue.service';
import { RunsService } from '../runs/runs.service';
import { UpdateService } from '../update/update.service';
import { situationRow, type TicketFacts } from './situation';

const PAUSE_TEXT: Record<string, string> = {
  limit: '5-Stunden-Limit',
  weekly: 'Wochenobergrenze',
  budget: 'Budget',
  daily: 'Tagesbudget',
  update: 'Update läuft',
};

/** HIVE-236b: the whole situation in one call; all deviations in full, the normal case only as a number. */
@Injectable()
export class SituationService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly board: BoardService,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly machines: MachinesService,
    private readonly update: UpdateService,
    private readonly ci: GithubCiService,
  ) {}

  async situation(now = Date.now()): Promise<Situation> {
    const projectRows = await this.db.select().from(projects);
    const project = new Map(projectRows.map((p) => [p.id, p]));
    const ids = [...project.keys()];
    const columns = new Map(
      ids.length ? (await this.db.select().from(boardColumns).where(inArray(boardColumns.projectId, ids))).map((c) => [c.id, c]) : [],
    );
    const all = ids.length
      ? await this.db.select().from(tickets).where(and(inArray(tickets.projectId, ids), isNull(tickets.archivedAt)))
      : [];
    const byId = new Map(all.map((t) => [t.id, t]));
    const umbrellas = new Set(all.flatMap((t) => (t.parentId ? [t.parentId] : [])));
    let done = 0;
    let backlog = 0;
    const open = all.filter((t) => {
      const c = columns.get(t.columnId);
      if (!c) return false;
      if (isDoneColumn(c.name)) done++;
      else if (c.kind === 'backlog') backlog++;
      else return true;
      return false;
    });

    const rows: Situation['tickets'] = [];
    if (open.length) {
      const openIds = open.map((t) => t.id);
      const blockers = new Map(
        (await this.board.withBlockers(open.map((t) => ({ id: t.id }) as Ticket))).map((t) => [t.id, openBlockers(t.blockedBy).map((b) => b.key)]),
      );
      const runRows = await this.db.select().from(agentRuns).where(inArray(agentRuns.ticketId, openIds)).orderBy(desc(agentRuns.createdAt));
      const rank = new Map((await this.runs.queuedRanked()).map((q, i) => [q.run.id, i + 1]));
      const questions = new Set(
        (
          await this.db
            .select({ ticketId: comments.ticketId, question: comments.question, answers: comments.answers })
            .from(comments)
            .where(and(inArray(comments.ticketId, openIds), isNull(comments.deletedAt)))
        )
          .filter((c) => c.question != null && c.answers == null)
          .map((c) => c.ticketId),
      );
      const step = new Map<string, { at: number; summary: string }>();
      for (const r of runRows) {
        if (r.status !== 'running') continue;
        const [s] = await this.db.select().from(runActivity).where(eq(runActivity.runId, r.id)).orderBy(desc(runActivity.id)).limit(1);
        if (s) step.set(r.id, { at: s.at.getTime(), summary: s.summary });
      }
      for (const t of open) {
        if (umbrellas.has(t.id)) continue; // an umbrella ticket is never worked on itself
        const p = project.get(t.projectId)!;
        const mine = runRows.filter((r) => r.ticketId === t.id);
        const active = mine.find((r) => r.status === 'queued' || r.status === 'running' || r.status === 'waiting');
        const finished = mine.find((r) => !(r.status === 'queued' || r.status === 'running' || r.status === 'waiting'));
        const s = active ? step.get(active.id) : undefined;
        const siblings = (t.dependsOn ?? [])
          .map((d) => byId.get(d))
          .filter((d): d is NonNullable<typeof d> => !!d && !d.doneAt)
          .map((d) => `${p.key}-${d.number}`);
        const times = mine.flatMap((r) => [r.createdAt, r.startedAt, r.finishedAt]).map((d) => d?.getTime() ?? 0);
        const facts: TicketFacts = {
          key: `${p.key}-${t.number}`,
          title: t.title,
          column: columns.get(t.columnId)!.name,
          triggerRole: columns.get(t.columnId)!.triggerRole,
          idleSince: t.updatedAt.getTime(),
          lastMovementAt: Math.max(t.updatedAt.getTime(), s?.at ?? 0, ...times),
          systemTags: t.systemTags,
          openQuestion: questions.has(t.id),
          blockers: t.forceStart ? [] : [...(blockers.get(t.id) ?? []), ...siblings],
          projectPaused: p.paused,
          activeRun: active
            ? {
                role: active.role,
                status: active.status as 'queued' | 'running' | 'waiting',
                rank: rank.get(active.id) ?? null,
                lastStepAt: s?.at ?? null,
                lastStep: s?.summary ?? null,
                startedAt: active.startedAt?.getTime() ?? null,
              }
            : null,
          lastRun: finished ? { status: finished.status } : null,
          // every developer run after the first one is a return (review sent it back, or a failed run was repeated)
          returns: Math.max(0, mine.filter((r) => r.role === 'developer').length - 1),
        };
        rows.push(situationRow(facts, now));
      }
    }
    return {
      generatedAt: new Date(now).toISOString(),
      frame: await this.frame(projectRows),
      tickets: rows,
      deviationCount: rows.filter((r) => r.deviations.length).length,
      counts: { done, backlog },
    };
  }

  private async frame(projectRows: (typeof projects.$inferSelect)[]): Promise<Situation['frame']> {
    const q = await this.queue.state();
    const upd = await this.update.status();
    const machineList = await this.machines.list();
    const ci: Situation['frame']['ci'] = [];
    for (const p of projectRows.filter((x) => x.githubRepo)) {
      const branch = p.githubBaseBranch ?? 'dev';
      let state: Situation['frame']['ci'][number]['state'] = 'unknown';
      try {
        const res = await this.ci.status({ role: 'orchestrator', ticketKey: null, projectId: p.id }, branch);
        const r = res.runs[0];
        if (r) state = r.status !== 'completed' ? 'running' : r.conclusion === 'success' ? 'green' : r.conclusion === 'failure' ? 'red' : 'unknown';
      } catch {
        // no token or GitHub unreachable: the frame says "unknown" instead of failing the whole call
      }
      ci.push({ project: p.key, branch, state });
    }
    const pct = (v: number | null | undefined) => (typeof v === 'number' ? v : null);
    return {
      pause: {
        paused: !!q.pausedReason || !!q.pausedUntil,
        reason: q.pausedReason ? (PAUSE_TEXT[q.pausedReason] ?? q.pausedReason) : null,
        until: q.pausedUntil,
      },
      machines: machineList
        .filter((m) => !m.revokedAt)
        .map((m) => ({ name: m.name, online: m.online, version: m.appVersion })),
      versions: { server: upd.current, latest: upd.latest, updateAvailable: upd.updateAvailable },
      ci,
      budgets: {
        fiveHourPercent: pct(q.windows?.five_hour?.utilization),
        weekPercent: pct(q.windows?.seven_day?.utilization),
        weeklyBudgetPercent: pct(q.weeklyBudget),
        dayUsedPercent: pct(q.daily?.used),
        dayAllowancePercent: pct(q.daily?.allowance),
      },
      runs: { running: q.running, queued: q.queued },
    };
  }
}
