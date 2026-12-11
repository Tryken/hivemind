import { Injectable } from '@nestjs/common';
import type { AgentRun, RunnableRole } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { RunsService, toRun } from './runs.service';
import { QueueService } from './queue.service';
import { ServerRunnerService } from './server-runner.service';

/** Manual start/stop of agent runs, shared by the REST API and the MCP connector. */
@Injectable()
export class RunControlService {
  constructor(
    private readonly runs: RunsService,
    private readonly queue: QueueService,
    private readonly board: BoardService,
    private readonly machines: MachinesService,
    private readonly serverRunner: ServerRunnerService,
  ) {}

  async start(ticketKey: string, role: RunnableRole): Promise<{ queued: boolean }> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    const run = await this.runs.enqueue(ticket.id, role);
    await this.queue.tick();
    return { queued: !!run };
  }

  async stop(id: string): Promise<AgentRun> {
    const run = await this.runs.get(id);
    if (run.status === 'running' && run.machineId)
      await this.machines.hub.call(run.machineId, 'run.stop', { runId: id }, 5_000).catch(() => undefined);
    else if (run.status === 'running') this.serverRunner.stop(id); // F-16: server run
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting')
      return toRun(await this.runs.setStatus(id, 'stopped'));
    return toRun(run);
  }
}
