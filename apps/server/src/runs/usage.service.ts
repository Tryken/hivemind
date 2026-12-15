import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, gte } from 'drizzle-orm';
import { aggregateUsage, previewUsage, type UsagePreview, type UsageReport, type UsageRow } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, projects, tickets } from '../db/schema';
import { BoardService } from '../board/board.service';
import { QueueService } from './queue.service';

const DAY_MS = 86_400_000;
/** Calendar day in the user's time zone, same as the daily budget. */
const dayOf = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });

/** HIVE-127: token usage aggregated from the existing run rows (F-14), nothing new is recorded. */
@Injectable()
export class UsageService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly queue: QueueService,
    private readonly board: BoardService,
  ) {}

  private async rows(days: number): Promise<(UsageRow & { projectKey: string })[]> {
    const since = new Date(Date.now() - days * DAY_MS);
    const list = await this.db
      .select({
        projectKey: projects.key,
        number: tickets.number,
        title: tickets.title,
        points: tickets.storyPoints,
        doneAt: tickets.doneAt,
        role: agentRuns.role,
        model: agentRuns.model,
        at: agentRuns.createdAt,
        input: agentRuns.inputTokens,
        output: agentRuns.outputTokens,
        cache: agentRuns.cacheTokens,
      })
      .from(agentRuns)
      .innerJoin(projects, eq(projects.id, agentRuns.projectId))
      .leftJoin(tickets, eq(tickets.id, agentRuns.ticketId))
      .where(gte(agentRuns.createdAt, since))
      .orderBy(asc(agentRuns.createdAt));
    return list.map((r) => ({
      projectKey: r.projectKey,
      ticketKey: r.number === null ? null : `${r.projectKey}-${r.number}`,
      title: r.title ?? '',
      points: (r.points ?? null) as UsageRow['points'],
      done: !!r.doneAt,
      role: r.role,
      model: r.model,
      day: dayOf(r.at),
      input: r.input,
      output: r.output,
      cache: r.cache,
    }));
  }

  /** Daily and weekly budget in tokens, calibrated with today's tokens against the percent already used today. */
  private async budget(all: UsageRow[]) {
    const state = await this.queue.state();
    const today = dayOf(new Date());
    const usedToday = all.filter((r) => r.day === today).reduce((s, r) => s + r.input + r.output, 0);
    const pct = state.daily?.used ?? 0;
    const perPercent = pct > 0 && usedToday > 0 ? usedToday / pct : null;
    const tokens = (p: number | null | undefined) => (perPercent && p ? Math.round(perPercent * p) : null);
    return {
      usedToday,
      dailyTokens: state.daily?.enabled && state.daily.override !== 'off' ? tokens(state.daily.allowance) : null,
      weeklyTokens: tokens(state.weeklyBudget),
    };
  }

  /** `projectKey` undefined = whole workplace. */
  async report(days: number, projectKey?: string): Promise<UsageReport> {
    if (projectKey) await this.board.projectByKey(projectKey);
    const all = await this.rows(Math.max(days, 1));
    const { dailyTokens, weeklyTokens } = await this.budget(all);
    const rows = projectKey ? all.filter((r) => r.projectKey.toLowerCase() === projectKey.toLowerCase()) : all;
    return aggregateUsage(rows, { days, scope: projectKey ? 'project' : 'all', budget: { dailyTokens, weeklyTokens } });
  }

  /** Preview before the start: median of tickets with the same points (last 90 days, whole workplace). */
  async preview(ticketKey: string): Promise<UsagePreview> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    const all = await this.rows(90);
    const { usedToday, dailyTokens } = await this.budget(all);
    const finished = aggregateUsage(all, { days: 90, scope: 'all', limit: Infinity }).tickets;
    return previewUsage(ticket.storyPoints as UsagePreview['points'],finished, dailyTokens, usedToday);
  }
}
