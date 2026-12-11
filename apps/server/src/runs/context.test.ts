import { describe, expect, it } from 'vitest';
import { systemPrompt } from './context';

describe('systemPrompt', () => {
  it('tells consultant and developer to use CodeGraph before Glob/Grep/Read', () => {
    for (const role of ['consultant', 'developer'] as const) {
      const p = systemPrompt(role, '');
      expect(p).toContain('codegraph_explore');
      expect(p.indexOf('codegraph_explore')).toBeLessThan(p.indexOf('Glob/Grep/Read'));
    }
  });

  it('gives all three roles the CodeGraph example and the before-first-Grep rule', () => {
    for (const role of ['consultant', 'developer', 'reviewer'] as const) {
      const p = systemPrompt(role, '');
      expect(p).toContain('BEFORE your first Grep or Glob');
      expect(p).toContain('codegraph_explore("');
    }
  });

  it('tells the developer to push only the ticket branch', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HM-1-x' });
    expect(p).toContain('git push origin HEAD:HM-1-x');
    expect(p).not.toContain('HEAD:dev');
    expect(p).not.toContain('{{');
  });

  it('forbids pushing without a ticket branch and appends project rules', () => {
    const p = systemPrompt('developer', ' Use tabs ');
    expect(p).toContain('Never push');
    expect(p).toMatch(/Project rules:\nUse tabs$/);
    expect(systemPrompt('consultant', '')).not.toContain('push');
  });

  it('tells the developer to merge the base into the ticket branch and to use one plain command per call', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HM-1-x' });
    expect(p).toContain('git merge origin/dev');
    expect(p.indexOf('git merge origin/dev')).toBeLessThan(p.indexOf('git push origin HEAD:HM-1-x'));
    expect(p).toContain('one plain command per call');
    expect(systemPrompt('reviewer', '', { baseBranch: 'dev' })).toContain('one after another');
  });

  it('tells the reviewer to test, merge into the base branch and send defects back', () => {
    const p = systemPrompt('reviewer', '', { baseBranch: 'main' });
    expect(p).toContain('pnpm test:cov');
    expect(p).toContain('git push origin HEAD:main');
    expect(p).toContain('"Bereit zum Testen"');
    expect(p).not.toContain('{{');
  });
});
