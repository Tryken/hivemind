import { describe, expect, it } from 'vitest';
import {
  AREA_LEVELS,
  GRANT_TEMPLATES,
  PERMISSION_AREAS,
  hasLevel,
  isProjectTool,
  levelOf,
  mayMoveTo,
  mayUseOp,
  mayUseTool,
  resolveGrant,
} from './grants';
import { WAIT_COLUMN_NAME } from './board';

describe('grants (HIVE-208)', () => {
  it('areas have 3-4 levels beyond none and templates are data', () => {
    for (const a of PERMISSION_AREAS) expect(AREA_LEVELS[a].length - 1).toBeGreaterThanOrEqual(2);
    expect(Object.keys(GRANT_TEMPLATES).sort()).toEqual(['consultant', 'designer', 'developer', 'orchestrator', 'reviewer']);
  });

  it('unknown role, unknown tool, unknown level: nothing allowed', () => {
    const g = resolveGrant('stranger');
    expect(mayUseTool(g, 'board.comment')).toBe(false);
    expect(mayUseTool(resolveGrant('developer'), 'board.unknown')).toBe(false);
    expect(mayUseTool(resolveGrant('developer'), 'toString')).toBe(false);
    expect(levelOf(resolveGrant('developer', { levels: { board: 'bogus' } }), 'board')).toBe('none');
    expect(hasLevel(resolveGrant('developer'), 'board', 'none')).toBe(false);
    expect(resolveGrant('constructor').levels).toEqual({});
  });

  it('overrides replace levels, rights and target columns', () => {
    const g = resolveGrant('developer', { levels: { board: 'read' }, rights: [], targetColumns: ['Fertig'] });
    expect(mayUseTool(g, 'board.comment')).toBe(false);
    expect(mayUseTool(g, 'board.get_ticket')).toBe(true);
    expect(mayUseTool(g, 'docs.record_decision')).toBe(false);
    expect(mayMoveTo(g, 'fertig')).toBe(true);
    expect(mayMoveTo(resolveGrant('developer', 'garbage'), 'Review')).toBe(true);
  });

  it('target columns: refused outside the list, legacy wait name accepted', () => {
    const dev = resolveGrant('developer');
    expect(mayMoveTo(dev, 'Review')).toBe(true);
    expect(mayMoveTo(dev, ' review ')).toBe(true);
    expect(mayMoveTo(dev, 'Fertig')).toBe(false);
    expect(mayMoveTo(dev, 'Bereit zum Testen')).toBe(false);
    expect(mayMoveTo(dev, 'Rückfrage')).toBe(true);
    expect(mayMoveTo(dev, WAIT_COLUMN_NAME)).toBe(true);
    expect(mayMoveTo(resolveGrant('orchestrator'), 'Fertig')).toBe(true);
  });

  it('reviewer merges: highest code level, hands over to testing, not to Review/Fertig', () => {
    const g = resolveGrant('reviewer');
    expect(hasLevel(g, 'code', 'merge')).toBe(true);
    expect(hasLevel(resolveGrant('developer'), 'code', 'merge')).toBe(false);
    expect(mayMoveTo(g, 'Bereit zum Testen')).toBe(true);
    expect(mayMoveTo(g, 'Bereit')).toBe(true);
    expect(mayMoveTo(g, 'Fertig')).toBe(false);
    expect(mayUseTool(g, 'board.split_ticket')).toBe(false);
    expect(mayUseTool(g, 'docs.record_decision')).toBe(false);
  });

  it('consultant splits, nobody else does', () => {
    for (const r of Object.keys(GRANT_TEMPLATES)) expect(mayUseTool(resolveGrant(r), 'board.split_ticket')).toBe(r === 'consultant');
    expect(mayMoveTo(resolveGrant('consultant'), 'Bereit')).toBe(true);
    expect(mayMoveTo(resolveGrant('consultant'), 'Review')).toBe(false);
  });

  it('designer delivers drafts and hands back via Bereit; design access is a right', () => {
    const g = resolveGrant('designer');
    expect(g.rights).toContain('design_files');
    expect(hasLevel(g, 'code', 'publish')).toBe(true);
    expect(mayMoveTo(g, 'Bereit')).toBe(true);
    expect(mayMoveTo(g, 'Review')).toBe(false);
    expect(mayUseTool(g, 'board.request_permission')).toBe(true); // HIVE-222
    expect(mayUseTool(resolveGrant('reviewer'), 'board.request_permission')).toBe(true);
  });

  it('developer sends UI work to Design and to Review; asks for permissions and records decisions', () => {
    const g = resolveGrant('developer');
    expect(mayMoveTo(g, 'Design')).toBe(true);
    expect(mayMoveTo(g, 'Review')).toBe(true);
    expect(mayUseTool(g, 'board.request_permission')).toBe(true);
    expect(mayUseTool(g, 'docs.record_decision')).toBe(true);
    expect(mayUseTool(g, 'board.start_agent')).toBe(false);
    expect(mayUseTool(g, 'board.create_tickets')).toBe(false);
    expect(mayUseTool(g, 'docs.search')).toBe(true);
  });

  it('orchestrator manages the board and agents, has no own-ticket or decision tools', () => {
    const g = resolveGrant('orchestrator');
    for (const m of ['board.list_tickets', 'board.create_tickets', 'board.start_agent', 'board.stop_agent', 'docs.toc'])
      expect(mayUseTool(g, m)).toBe(true);
    for (const m of ['docs.record_decision', 'docs.index', 'board.split_ticket'])
      expect(mayUseTool(g, m)).toBe(false);
    expect(isProjectTool('board.start_agent')).toBe(true);
    expect(isProjectTool('board.comment')).toBe(false);
    expect(isProjectTool('nope')).toBe(false);
  });

  it('connector ops need board manage; start/stop need the agent level', () => {
    const o = resolveGrant('orchestrator');
    expect(mayUseOp(o, 'move_ticket')).toBe(true);
    expect(mayUseOp(o, 'start_agent')).toBe(true);
    expect(mayUseOp(o, 'stop_agent')).toBe(true);
    expect(mayUseOp(resolveGrant('developer'), 'move_ticket')).toBe(false);
    // HIVE-228: only the orchestrator (and the connector), never the agent roles
    expect(mayUseOp(o, 'set_weekly_budget')).toBe(true);
    for (const r of ['developer', 'reviewer', 'designer', 'consultant'] as const)
      expect(mayUseOp(resolveGrant(r), 'set_weekly_budget')).toBe(false);
    const noAgents = resolveGrant('orchestrator', { levels: { agents: 'read' } });
    expect(mayUseOp(noAgents, 'start_agent')).toBe(false);
    expect(mayUseOp(noAgents, 'stop_agent')).toBe(false);
    expect(mayUseOp(noAgents, 'move_ticket')).toBe(true);
    const startOnly = resolveGrant('orchestrator', { levels: { agents: 'start' } });
    expect(mayUseOp(startOnly, 'start_agent')).toBe(true);
    expect(mayUseOp(startOnly, 'stop_agent')).toBe(false);
  });
});
