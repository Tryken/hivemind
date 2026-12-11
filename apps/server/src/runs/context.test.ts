import { describe, expect, it } from 'vitest';
import { systemPrompt } from './context';

describe('systemPrompt', () => {
  it('tells the developer to merge and push to the base branch when auto-merge is on', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', autoMerge: true });
    expect(p).toContain('git merge origin/dev');
    expect(p).toContain('git push origin HEAD:dev');
    expect(p).not.toContain('{{MERGE}}');
  });

  it('asks consultant and developer to report progress, not the orchestrator', () => {
    for (const r of ['consultant', 'developer'] as const) {
      expect(systemPrompt(r, '')).toContain('report_progress');
      expect(systemPrompt(r, '')).toContain('every 10 turns');
    }
    expect(systemPrompt('orchestrator', '')).not.toContain('report_progress');
  });

  it('forbids pushing without auto-merge and appends project rules', () => {
    const p = systemPrompt('developer', ' Use tabs ');
    expect(p).toContain('Never push');
    expect(p).toMatch(/Project rules:\nUse tabs$/);
    expect(systemPrompt('consultant', '')).not.toContain('push');
  });
});
