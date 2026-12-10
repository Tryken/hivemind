import { BadRequestException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { MachinesService } from '../machines/machines.service';
import { BoardToolSchemas, type BoardToolMethod, type RunnableRole } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { AttachmentsService } from '../board/attachments.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RunsService, type RunRow } from './runs.service';
import { QueueService } from './queue.service';

const ROLE_NAME: Record<RunnableRole, string> = { consultant: 'Consultant', developer: 'Entwickler' };
const isMethod = (m: string): m is BoardToolMethod => Object.hasOwn(BoardToolSchemas, m);

/**
 * F-12: board tools called by agents on a machine, relayed through the tunnel. Every call names its run;
 * only a run that is running on the calling machine may touch its own ticket. Nothing else is reachable.
 */
@Injectable()
export class AgentToolsService implements OnModuleInit {
  constructor(
    private readonly machines: MachinesService,
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly attachments: AttachmentsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.machines.onRequest((machineId, method, params) => this.handle(machineId, method, params));
  }

  async handle(machineId: string, method: string, params: unknown): Promise<unknown> {
    if (!isMethod(method)) throw new NotFoundException(`Unbekannte Methode ${method}`);
    const parsed = BoardToolSchemas[method].safeParse(params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    const input = parsed.data as { runId: string };
    const run = await this.runs.runningOn(machineId, input.runId);
    const key = await this.runs.ticketKeyOf(run);
    return this.dispatch(method, parsed.data, run, key, machineId);
  }

  private async dispatch(method: BoardToolMethod, input: unknown, run: RunRow, key: string, machineId: string) {
    const author = { role: run.role as RunnableRole, name: ROLE_NAME[run.role as RunnableRole] };
    switch (method) {
      case 'board.get_ticket': {
        const d = await this.board.ticketDetail(key);
        return {
          key,
          title: d.ticket.title,
          description: d.ticket.description,
          storyPoints: d.ticket.storyPoints,
          comments: d.comments.map((c) => ({ author: c.authorName, body: c.body })),
          attachments: d.attachments.map((a) => a.fileName),
        };
      }
      case 'board.comment': {
        const { body } = input as { body: string };
        await this.board.addComment(key, author, body);
        return { ok: true };
      }
      case 'board.update_ticket': {
        const { title, description } = input as { title?: string; description?: string };
        await this.board.updateTicket(key, { title, description });
        return { ok: true };
      }
      case 'board.set_points': {
        const { points } = input as { points: number };
        await this.board.updateTicket(key, { storyPoints: points as never });
        return { ok: true };
      }
      case 'board.move_status': {
        const { column } = input as { column: string };
        const { ticket } = await this.board.ticketByKey(key);
        const col = await this.board.columnByName(ticket.projectId, column);
        if (!col) throw new NotFoundException(`Spalte „${column}“ gibt es nicht`);
        await this.board.moveTicket(key, { columnId: col.id, position: 0 });
        if (/test/i.test(col.name)) await this.notifications.create('ready', `${key} ist bereit zum Testen`, ticket.id);
        return { ok: true };
      }
      case 'board.attach_file': {
        const f = input as { fileName: string; mimeType: string; dataBase64: string };
        const a = await this.attachments.add(key, {
          fileName: f.fileName,
          mimeType: f.mimeType,
          data: Buffer.from(f.dataBase64, 'base64'),
        });
        return { id: a.id, fileName: a.fileName };
      }
      case 'board.ask_user': {
        const { runId: _r, ...question } = input as { runId: string; title: string; questions: never[] };
        const { ticket } = await this.board.ticketByKey(key);
        const waitCol = await this.board.columnByName(ticket.projectId, 'Rückfrage');
        await this.board.addComment(key, author, question.title, { ...question, returnColumnId: ticket.columnId });
        if (waitCol && waitCol.id !== ticket.columnId)
          await this.board.moveTicket(key, { columnId: waitCol.id, position: 0 });
        await this.notifications.create('question', `${author.name} fragt: ${question.title}`, ticket.id);
        return { ok: true, note: 'Frage gestellt. Beende den Lauf jetzt.' };
      }
      case 'run.finished': {
        const result = input as Parameters<RunsService['finish']>[1];
        const finished = await this.runs.finish(machineId, result);
        if (result.status === 'done') await this.queue.handOver(finished);
        if (result.status === 'limited') await this.queue.pause(result.resetsAt ?? Date.now() + 60 * 60_000);
        await this.queue.tick();
        return { ok: true };
      }
    }
  }
}
