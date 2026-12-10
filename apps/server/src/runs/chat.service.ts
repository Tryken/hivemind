import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { ChatMessage, ChatState } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentRuns, chatMessages } from '../db/schema';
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

/** F-15: the chat is stored; each orchestrator run sees only the last few messages. */
@Injectable()
export class ChatService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventsService,
    private readonly board: BoardService,
    private readonly runs: RunsService,
  ) {}

  async state(projectKey: string): Promise<ChatState> {
    const p = await this.board.projectByKey(projectKey);
    return { messages: await this.recent(p.id, 100), busy: await this.busy(p.id) };
  }

  async recent(projectId: string, limit: number): Promise<ChatMessage[]> {
    const rows = await this.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.projectId, projectId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(limit);
    return rows.reverse().map(toMessage);
  }

  /** Stores the message and queues one orchestrator run (a queued run will read all new messages). */
  async send(projectKey: string, body: string): Promise<ChatMessage> {
    const p = await this.board.projectByKey(projectKey);
    const msg = await this.add(p.id, 'user', body, null);
    await this.runs.enqueueChat(p.id);
    return msg;
  }

  async add(projectId: string, role: ChatMessage['role'], body: string, runId: string | null): Promise<ChatMessage> {
    const [row] = await this.db.insert(chatMessages).values({ projectId, role, body, runId }).returning();
    const msg = toMessage(row!);
    this.events.emit({ name: 'chat.message', data: msg });
    return msg;
  }

  private async busy(projectId: string): Promise<boolean> {
    const [r] = await this.db
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.projectId, projectId),
          isNull(agentRuns.ticketId),
          eq(agentRuns.role, 'orchestrator'),
          inArray(agentRuns.status, ['queued', 'running']),
        ),
      );
    return !!r;
  }
}
