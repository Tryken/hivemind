import { describe, expect, it } from 'vitest';
import { BoardToolSchemas } from './agents';
import { boardToolNames, orchestratorToolNames } from './runner';

describe('report_progress (HIVE-51)', () => {
  const s = BoardToolSchemas['board.report_progress'];
  const ok = { runId: 'r', percent: 40, doing: 'Tests schreiben', next: 'Doku' };

  it('validates percent, doing and next', () => {
    expect(s.safeParse(ok).success).toBe(true);
    expect(s.safeParse({ ...ok, percent: 101 }).success).toBe(false);
    expect(s.safeParse({ ...ok, percent: -1 }).success).toBe(false);
    expect(s.safeParse({ ...ok, percent: 4.5 }).success).toBe(false);
    expect(s.safeParse({ ...ok, doing: ' ' }).success).toBe(false);
    expect(s.safeParse({ ...ok, next: '' }).success).toBe(false);
    expect(s.safeParse({ ...ok, next: 'x'.repeat(201) }).success).toBe(false);
  });

  it('is allowed for board roles, not for the orchestrator', () => {
    expect(boardToolNames).toContain('mcp__board__report_progress');
    expect(orchestratorToolNames).not.toContain('mcp__board__report_progress');
  });
});
