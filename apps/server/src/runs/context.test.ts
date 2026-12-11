import { describe, expect, it } from 'vitest';
import { handoverComment, systemPrompt, taskPrompt } from './context';

const task = (comments: { authorName: string; body: string }[]) =>
  taskPrompt({
    projectName: 'P',
    projectDoc: '',
    ticketKey: 'HM-1',
    title: 't',
    description: 'd',
    storyPoints: 3,
    comments: comments as never,
    baseBranch: 'dev',
  });

describe('HIVE-23 hand-over', () => {
  it('builds a German comment without exclamation marks', () => {
    const body = handoverComment('limited', undefined, {
      files: ['a.ts', 'b.ts'],
      lastStep: 'Edit a.ts',
      commit: 'abc123',
      pushed: true,
      skipped: ['.env'],
      error: 'Hinweis eins!',
    });
    expect(body).toContain('5-Stunden-Limit');
    expect(body).toContain('`a.ts`');
    expect(body).toContain('Edit a.ts');
    expect(body).toContain('gepusht');
    expect(body).toContain('.env');
    expect(body).not.toContain('!');
  });

  it('reports failure reason, local-only commits and missing changes', () => {
    expect(handoverComment('failed', 'kaputt', { files: [], pushed: false })).toMatch(/Fehler: kaputt[\s\S]*keine uncommitteten/);
    expect(handoverComment('stopped', undefined, { files: ['x'], pushed: false, commit: 'c' })).toContain('nur lokal');
    expect(handoverComment('waiting', undefined, { files: [], pushed: true })).toContain('Remote gepusht');
  });

  it('adds the interruption hint to the next prompt only after a hand-over comment', () => {
    expect(task([{ authorName: 'x', body: 'hallo' }])).not.toContain('Unterbrochener Lauf');
    const p = task([{ authorName: 'Entwickler', body: 'Übergabe: Der Lauf wurde gestoppt.' }]);
    expect(p).toContain('git log');
    expect(p).toContain('git diff dev...HEAD');
  });
});

describe('systemPrompt', () => {
  it('tells the developer to merge and push to the base branch when auto-merge is on', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', autoMerge: true });
    expect(p).toContain('git merge origin/dev');
    expect(p).toContain('git push origin HEAD:dev');
    expect(p).not.toContain('{{MERGE}}');
  });

  it('forbids pushing without auto-merge and appends project rules', () => {
    const p = systemPrompt('developer', ' Use tabs ');
    expect(p).toContain('Never push');
    expect(p).toMatch(/Project rules:\nUse tabs$/);
    expect(systemPrompt('consultant', '')).not.toContain('push');
  });
});
