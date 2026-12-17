import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { ORCHESTRATOR_OPS } from '@ab/shared';
import { AgentToolsService } from './tools.service';

function setup(role: string, projectId = 'p1') {
  const run = { id: 'r1', role, projectId, ticketId: role === 'orchestrator' ? null : 't1' };
  const ci = { status: vi.fn(), run: vi.fn() };
  const board = { projectById: vi.fn(), board: vi.fn() };
  const docs = {
    search: vi.fn().mockResolvedValue([]),
    expand: vi.fn().mockResolvedValue({ node: { id: 'n' }, related: [] }),
    recordDecision: vi.fn(),
  };
  const reportProgress = vi.fn().mockResolvedValue(run);
  const runs = {
    runningOn: vi.fn().mockResolvedValue(run),
    ticketKeyOf: vi.fn().mockResolvedValue('HM-1'),
    reportProgress,
  };
  const ciWait = { start: vi.fn().mockResolvedValue({ ok: true }) };
  const svc = new AgentToolsService(
    {} as never,
    runs as never,
    {} as never,
    board as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    docs as never,
    ci as never,
    ciWait as never,
  );
  return { svc, board, docs, reportProgress, ci, runs, ciWait };
}

describe('ci tools (HIVE-138)', () => {
  it('hands role, own ticket and project from the run (never from the call) to the CI service', async () => {
    const { svc, ci } = setup('developer');
    ci.status.mockResolvedValue({ runs: [] });
    ci.run.mockResolvedValue({ started: 'CI' });
    expect(await svc.handle('m', 'ci.status', { runId: 'r1', branch: 'HIVE-1-x' })).toEqual({ runs: [] });
    expect(ci.status).toHaveBeenCalledWith({ role: 'developer', ticketKey: 'HM-1', projectId: 'p1' }, 'HIVE-1-x');
    await svc.handle('m', 'ci.run_workflow', { runId: 'r1', name: 'CI', branch: 'HIVE-1-x', explicit: true });
    expect(ci.run).toHaveBeenCalledWith({ role: 'developer', ticketKey: 'HM-1', projectId: 'p1' }, 'CI', 'HIVE-1-x', true);
  });

  it('routes ci.wait with the actor of the run (HIVE-167)', async () => {
    const { svc, ciWait } = setup('developer');
    await svc.handle('m', 'ci.wait', { runId: 'r1', branch: 'HIVE-1-x' });
    expect(ciWait.start).toHaveBeenCalledWith({ role: 'developer', ticketKey: 'HM-1', projectId: 'p1' }, 'HIVE-1-x');
  });

  it('refuses `inputs` in the agent tunnel', async () => {
    const { svc, ci } = setup('developer');
    await expect(
      svc.handle('m', 'ci.run_workflow', { runId: 'r1', name: 'CI', branch: 'HIVE-1-x', inputs: { bump: 'major' } }),
    ).rejects.toThrow();
    expect(ci.run).not.toHaveBeenCalled();
  });

  it('passes no ticket for runs without one (orchestrator)', async () => {
    const { svc, ci, runs } = setup('orchestrator');
    runs.runningOn.mockResolvedValue({ id: 'r1', role: 'orchestrator', projectId: 'p1', ticketId: null });
    await svc.handle('m', 'ci.status', { runId: 'r1', branch: 'x' });
    expect(ci.status).toHaveBeenCalledWith({ role: 'orchestrator', ticketKey: null, projectId: 'p1' }, 'x');
  });
});

describe('orchestrator ops access table (HIVE-148)', () => {
  const ops = Object.keys(ORCHESTRATOR_OPS);

  it('lets the orchestrator call every op, in its own project, with the args of the call', async () => {
    const { svc } = setup('orchestrator');
    const fn = vi.fn().mockResolvedValue({ ok: 1 });
    svc.registerOrchestratorOps(fn);
    for (const op of ops) {
      const shape = ORCHESTRATOR_OPS[op as keyof typeof ORCHESTRATOR_OPS][1];
      const args = Object.fromEntries(
        Object.entries(shape)
          .filter(([, s]) => !(s as z.ZodType).isOptional())
          .map(([k, s]) => [k, sample(s as z.ZodType)]),
      );
      expect(await svc.handle('m', `orch.${op}`, { runId: 'r1', ...args })).toEqual({ ok: 1 });
      expect(fn).toHaveBeenLastCalledWith('p1', op, expect.objectContaining({ runId: 'r1' }), expect.objectContaining({ targetColumns: null }));
    }
  });

  it('forbids every op for developer, reviewer, designer and consultant', async () => {
    for (const role of ['developer', 'reviewer', 'designer', 'consultant']) {
      const { svc } = setup(role);
      const fn = vi.fn();
      svc.registerOrchestratorOps(fn);
      for (const op of ops) {
        const shape = ORCHESTRATOR_OPS[op as keyof typeof ORCHESTRATOR_OPS][1];
        const args = Object.fromEntries(
          Object.entries(shape)
            .filter(([, s]) => !(s as z.ZodType).isOptional())
            .map(([k, s]) => [k, sample(s as z.ZodType)]),
        );
        await expect(svc.handle('m', `orch.${op}`, { runId: 'r1', ...args })).rejects.toThrow(ForbiddenException);
      }
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('has no way to delete, update or change settings, and fails clearly before registration', async () => {
    const { svc } = setup('orchestrator');
    for (const m of ['board.delete_ticket', 'board.delete_column', 'server.update', 'app.update', 'orch.delete_ticket', 'orch.update_server'])
      await expect(svc.handle('m', m, { runId: 'r1', ticket: 'HM-1' })).rejects.toThrow(NotFoundException);
    await expect(svc.handle('m', 'orch.queue_state', { runId: 'r1' })).rejects.toThrow(ServiceUnavailableException);
  });
});

/** minimal valid value for a required op parameter */
function sample(s: z.ZodType): unknown {
  for (const v of ['HM-1', 'Bereit', 1, true, {}, [], 'today_off']) if (s.safeParse(v).success) return v;
  return 'x';
}

describe('usage.report (HIVE-87)', () => {
  function usageSetup() {
    const reportWindows = vi.fn().mockResolvedValue(undefined);
    const svc = new AgentToolsService(
      {} as never,
      {} as never,
      { reportWindows } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { svc, reportWindows };
  }

  it('passes windows and the note on to the queue', async () => {
    const { svc, reportWindows } = usageSetup();
    expect(await svc.handle('m', 'usage.report', { windows: {}, note: 'Nutzung nicht abrufbar' })).toEqual({ ok: true });
    expect(reportWindows).toHaveBeenCalledWith({}, 'Nutzung nicht abrufbar');
    const w = { seven_day: { utilization: 12, resetsAt: 5 } };
    await svc.handle('m', 'usage.report', { windows: w });
    expect(reportWindows).toHaveBeenLastCalledWith(w, null);
  });
});

describe('board.report_progress (HIVE-51)', () => {
  const ok = { runId: 'r1', percent: 40, doing: 'Tests schreiben', next: 'Doku' };

  it('stores the report for developer and consultant runs', async () => {
    for (const role of ['developer', 'consultant']) {
      const { svc, reportProgress } = setup(role);
      expect(await svc.handle('m', 'board.report_progress', ok)).toEqual({ ok: true });
      expect(reportProgress).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), {
        percent: 40,
        doing: 'Tests schreiben',
        next: 'Doku',
      });
    }
  });

  it('rejects invalid input and the orchestrator', async () => {
    const { svc, reportProgress } = setup('developer');
    await expect(svc.handle('m', 'board.report_progress', { ...ok, percent: 101 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(svc.handle('m', 'board.report_progress', { ...ok, doing: '' })).rejects.toThrow(BadRequestException);
    const orch = setup('orchestrator');
    await expect(orch.svc.handle('m', 'board.report_progress', ok)).rejects.toThrow(ForbiddenException);
    expect(reportProgress).not.toHaveBeenCalled();
    expect(orch.reportProgress).not.toHaveBeenCalled();
  });
});

describe('orchestrator ticket tools (HIVE-32)', () => {
  const row = (projectId: string) => ({
    ticket: { id: 't1', projectId, number: 32 },
    project: { key: 'HM' },
  });
  const detail = {
    ticket: {
      title: 'T',
      columnId: 'c1',
      priority: 2,
      storyPoints: 3,
      assignedRole: null,
      commentCount: 2,
      description: 'Text\n- [ ] eins\n- [x] zwei\nnoch Text',
    },
    comments: [
      { authorName: 'A', body: 'alt' },
      { authorName: 'B', body: 'neu' },
    ],
    attachments: [{ id: 'a1', fileName: 'bild.png' }],
  };
  const prep = (projectId = 'p1') => {
    const s = setup('orchestrator');
    s.board.projectById.mockResolvedValue({ key: 'HM' });
    s.board.board.mockResolvedValue({ columns: [{ id: 'c1', name: 'Bereit' }], tickets: [] });
    Object.assign(s.board, {
      ticketByKey: vi.fn().mockResolvedValue(row(projectId)),
      ticketDetail: vi.fn().mockResolvedValue(detail),
      updateTicket: vi.fn().mockResolvedValue({ title: 'Neu' }),
    });
    return s as typeof s & { board: Record<string, ReturnType<typeof vi.fn>> };
  };

  it('returns a short summary with criteria, last comment and attachment references only', async () => {
    const { svc } = prep();
    const r = (await svc.handle('m', 'board.read_ticket', { runId: 'r1', ticket: 'HM-32' })) as Record<string, unknown>;
    expect(r).toMatchObject({
      key: 'HM-32',
      column: 'Bereit',
      acceptanceCriteria: ['- [ ] eins', '- [x] zwei'],
      lastComment: { author: 'B', body: 'neu' },
      attachments: { count: 1, items: [{ id: 'a1', name: 'bild.png' }] },
    });
    expect(r).not.toHaveProperty('comments');
    expect(r).not.toHaveProperty('description');
  });

  it('returns the whole comment history with full=true', async () => {
    const { svc } = prep();
    const r = (await svc.handle('m', 'board.read_ticket', { runId: 'r1', ticket: 'HM-32', full: true })) as {
      comments: unknown[];
    };
    expect(r.comments).toHaveLength(2);
  });

  it('hides tickets of other projects', async () => {
    const { svc, board } = prep('other');
    await expect(svc.handle('m', 'board.read_ticket', { runId: 'r1', ticket: 'HM-32' })).rejects.toThrow(
      NotFoundException,
    );
    await expect(svc.handle('m', 'board.edit_ticket', { runId: 'r1', ticket: 'HM-32', title: 'x' })).rejects.toThrow(
      NotFoundException,
    );
    expect(board.updateTicket).not.toHaveBeenCalled();
  });

  it('never starts or stops agents on tickets of other projects', async () => {
    const { svc, runs } = prep('other');
    const calls = { enqueue: vi.fn(), stopForTicket: vi.fn() };
    Object.assign(runs, calls);
    await expect(
      svc.handle('m', 'board.start_agent', { runId: 'r1', ticket: 'HM-32', role: 'developer' }),
    ).rejects.toThrow(NotFoundException);
    await expect(svc.handle('m', 'board.stop_agent', { runId: 'r1', ticket: 'HM-32' })).rejects.toThrow(
      NotFoundException,
    );
    expect(calls.enqueue).not.toHaveBeenCalled();
    expect(calls.stopForTicket).not.toHaveBeenCalled();
  });

  it('updates validated fields', async () => {
    const { svc, board } = prep();
    const r = await svc.handle('m', 'board.edit_ticket', { runId: 'r1', ticket: 'hm-32', title: 'Neu', priority: 1 });
    expect(board.updateTicket).toHaveBeenCalledWith('HM-32', { title: 'Neu', priority: 1 });
    expect(r).toMatchObject({ ok: true, changed: ['title', 'priority'] });
  });

  it('rejects empty and invalid changes with a message', async () => {
    const { svc, board } = prep();
    await expect(svc.handle('m', 'board.edit_ticket', { runId: 'r1', ticket: 'HM-32' })).rejects.toThrow(
      /Nichts zu ändern/,
    );
    await expect(
      svc.handle('m', 'board.edit_ticket', { runId: 'r1', ticket: 'HM-32', storyPoints: 4 }),
    ).rejects.toThrow(BadRequestException);
    expect(board.updateTicket).not.toHaveBeenCalled();
  });

  it('keeps both tools away from developers', async () => {
    const { svc } = setup('developer');
    await expect(svc.handle('m', 'board.read_ticket', { runId: 'r1', ticket: 'HM-1' })).rejects.toThrow(
      ForbiddenException,
    );
    await expect(svc.handle('m', 'board.edit_ticket', { runId: 'r1', ticket: 'HM-1', title: 'x' })).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('orchestrator doc tools', () => {
  it('searches only the project of the run and never loads the board', async () => {
    const { svc, docs, board } = setup('orchestrator', 'p2');
    await svc.handle('m', 'docs.search', { runId: 'r1', query: 'F-12', limit: 3 });
    expect(docs.search).toHaveBeenCalledWith('p2', 'F-12', 3);
    await svc.handle('m', 'docs.expand', { runId: 'r1', id: 'x' });
    expect(docs.expand).toHaveBeenCalledWith('p2', 'x', { offset: undefined });
    await svc.handle('m', 'docs.expand', { runId: 'r1', id: 'x', offset: 1500 });
    expect(docs.expand).toHaveBeenLastCalledWith('p2', 'x', { offset: 1500 });
    expect(board.board).not.toHaveBeenCalled();
    expect(board.projectById).not.toHaveBeenCalled();
  });

  it('returns empty results as an empty list', async () => {
    const { svc } = setup('orchestrator');
    expect(await svc.handle('m', 'docs.search', { runId: 'r1', query: 'nichts' })).toEqual([]);
  });

  it('rejects record_decision for the orchestrator', async () => {
    const { svc, docs } = setup('orchestrator');
    await expect(svc.handle('m', 'docs.record_decision', { runId: 'r1', title: 't', summary: 's' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(docs.recordDecision).not.toHaveBeenCalled();
  });

  it('reports a missing entry as not found', async () => {
    const { svc, docs } = setup('orchestrator');
    docs.expand.mockResolvedValue(null);
    await expect(svc.handle('m', 'docs.expand', { runId: 'r1', id: 'x' })).rejects.toThrow(NotFoundException);
  });

  it('passes an invalid offset error through unchanged', async () => {
    const { svc, docs } = setup('orchestrator');
    docs.expand.mockRejectedValue(new BadRequestException('offset muss eine ganze Zahl ≥ 0 sein'));
    await expect(svc.handle('m', 'docs.expand', { runId: 'r1', id: 'x', offset: -1 })).rejects.toThrow(/offset/);
  });

  it('turns graph failures into a German message', async () => {
    const { svc, docs } = setup('orchestrator');
    docs.search.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(svc.handle('m', 'docs.search', { runId: 'r1', query: 'x' })).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(svc.handle('m', 'docs.search', { runId: 'r1', query: 'x' })).rejects.toThrow(/Dokumentation/);
  });

  it('still lets developers search docs but not use board-wide tools', async () => {
    const { svc, docs } = setup('developer');
    await svc.handle('m', 'docs.search', { runId: 'r1', query: 'x' });
    expect(docs.search).toHaveBeenCalledWith('p1', 'x', undefined);
    await expect(svc.handle('m', 'board.list_tickets', { runId: 'r1' })).rejects.toThrow(ForbiddenException);
  });
});

describe('permission grants (HIVE-208)', () => {
  function move(role: string) {
    const s = setup(role);
    const cols: Record<string, string> = { review: 'Review', fertig: 'Fertig', bereit: 'Bereit', design: 'Design' };
    Object.assign(s.board, {
      ticketByKey: vi.fn().mockResolvedValue({ ticket: { projectId: 'p1' } }),
      columnByName: vi.fn(async (_p: string, n: string) => ({ id: `c-${n}`, name: cols[n.toLowerCase()] ?? n })),
      moveTicket: vi.fn().mockResolvedValue({}),
    });
    return s as typeof s & { board: { moveTicket: ReturnType<typeof vi.fn> } };
  }

  it('rejects a move into a column outside the allowed targets', async () => {
    const { svc, board } = move('developer');
    await expect(svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Fertig' })).rejects.toThrow(ForbiddenException);
    expect(board.moveTicket).not.toHaveBeenCalled();
    await svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Review' });
    expect(board.moveTicket).toHaveBeenCalledTimes(1);
  });

  it('per default agent: developer sends UI to Design, reviewer cannot move to Review, consultant cannot reach Fertig', async () => {
    const dev = move('developer');
    await dev.svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Design' });
    expect(dev.board.moveTicket).toHaveBeenCalled();
    const rev = move('reviewer');
    await expect(rev.svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Review' })).rejects.toThrow(ForbiddenException);
    const con = move('consultant');
    await expect(con.svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Fertig' })).rejects.toThrow(ForbiddenException);
    const des = move('designer');
    await des.svc.handle('m', 'board.move_status', { runId: 'r1', column: 'Bereit' });
    expect(des.board.moveTicket).toHaveBeenCalled();
  });

  it('only roles with the right split tickets, record decisions or ask for permissions', async () => {
    const calls: [string, string, Record<string, unknown>][] = [
      ['developer', 'board.split_ticket', { tickets: [{ title: 'a', points: 1 }, { title: 'c', points: 2 }] }],
      ['reviewer', 'docs.record_decision', { title: 't', summary: 's' }],
      ['consultant', 'board.request_permission', { command: 'x', reason: 'y' }],
      ['designer', 'board.request_permission', { command: 'x', reason: 'y' }],
    ];
    for (const [role, method, args] of calls) {
      const { svc } = setup(role);
      await expect(svc.handle('m', method, { runId: 'r1', ...args })).rejects.toThrow(/nicht erlaubt/);
    }
  });

  it('a run without a ticket cannot use ticket tools, an unknown role nothing', async () => {
    const { svc } = setup('orchestrator');
    await expect(svc.handle('m', 'board.comment', { runId: 'r1', body: 'x' })).rejects.toThrow(/ohne Ticket nicht erlaubt/);
    const stranger = setup('stranger');
    await expect(stranger.svc.handle('m', 'board.comment', { runId: 'r1', body: 'x' })).rejects.toThrow(ForbiddenException);
    await expect(stranger.svc.handle('m', 'docs.search', { runId: 'r1', query: 'x' })).resolves.toBeDefined();
  });
});
