import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { ChatMessage, ChatState } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, chatMessages, projects } from '../db/schema';
import { EventsService } from '../events/events.service';
import { BoardService } from '../board/board.service';
import { RunsService } from './runs.service';

type Row = typeof chatMessages.$inferSelect;
const toMessage = (r: Row): ChatMessage => ({
  id: r.id,
  projectId: r.projectId,
  role: r.role as ChatMessage['role'],
  body: r.body,
  createdAt: r.createdAt.toISOString(),
});

/**
 * F-15 / HIVE-210: there is one server-wide orchestrator chat. Each orchestrator run sees only the last few
 * messages. A run still needs a context project (project doc, board, config); see `contextProject`.
 */
@Injectable()
export class ChatService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    private readonly board: BoardService,
    private readonly runs: RunsService,
  ) {}

  async state(): Promise<ChatState> {
    return { messages: await this.recent(100), busy: await this.busy() };
  }

  async recent(limit: number): Promise<ChatMessage[]> {
    const rows = await this.db.select().from(chatMessages).orderBy(desc(chatMessages.createdAt)).limit(limit);
    return rows.reverse().map(toMessage);
  }

  /**
   * Context project of a message: the named one, else the project of the newest message that had one, else the
   * oldest project. Without any project the chat cannot give context and answers 422.
   */
  async contextProject(projectKey?: string): Promise<{ id: string; named: boolean }> {
    if (projectKey) return { id: (await this.board.projectByKey(projectKey)).id, named: true };
    const [last] = await this.db
      .select({ id: chatMessages.projectId })
      .from(chatMessages)
      .where(isNotNull(chatMessages.projectId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(1);
    if (last?.id) return { id: last.id, named: false };
    const [first] = await this.db.select({ id: projects.id }).from(projects).orderBy(asc(projects.createdAt)).limit(1);
    if (!first) throw new UnprocessableEntityException('Lege zuerst ein Projekt an, damit der Orchestrator Kontext hat');
    return { id: first.id, named: false };
  }

  /** Stores the message and queues one orchestrator run (a queued run will read all new messages). */
  async send(body: string, projectKey?: string): Promise<ChatMessage> {
    const ctx = await this.contextProject(projectKey);
    const msg = await this.add(ctx.named ? ctx.id : null, 'user', body, null);
    await this.runs.enqueueChat(ctx.id);
    return msg;
  }

  async add(projectId: string | null, role: ChatMessage['role'], body: string, runId: string | null): Promise<ChatMessage> {
    const [row] = await this.db.insert(chatMessages).values({ projectId, role, body, runId }).returning();
    const msg = toMessage(row!);
    this.events.emit({ name: 'chat.message', data: msg });
    return msg;
  }

  private async busy(): Promise<boolean> {
    const [r] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(
        and(isNull(agentRuns.ticketId), eq(agentRuns.role, 'orchestrator'), inArray(agentRuns.status, ['queued', 'running'])),
      );
    return !!r;
  }
}
