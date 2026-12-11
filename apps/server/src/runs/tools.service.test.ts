import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AgentToolsService } from './tools.service';

function setup(role: string, projectId = 'p1') {
  const run = { id: 'r1', role, projectId };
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
  );
  return { svc, board, docs, reportProgress };
}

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

describe('orchestrator doc tools', () => {
  it('searches only the project of the run and never loads the board', async () => {
    const { svc, docs, board } = setup('orchestrator', 'p2');
    await svc.handle('m', 'docs.search', { runId: 'r1', query: 'F-12', limit: 3 });
    expect(docs.search).toHaveBeenCalledWith('p2', 'F-12', 3);
    await svc.handle('m', 'docs.expand', { runId: 'r1', id: 'x' });
    expect(docs.expand).toHaveBeenCalledWith('p2', 'x');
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
