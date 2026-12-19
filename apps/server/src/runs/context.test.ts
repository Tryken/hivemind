import { describe, expect, it } from 'vitest';
import { fullCommentIds, handoverComment, runBudget, summaryOf, systemPrompt, taskPrompt } from './context';

describe('HIVE-25 runBudget', () => {
  const q = (answers: Record<string, string> | null, authorRole = 'developer') =>
    ({
      authorRole,
      question: { title: 't', returnColumnId: null, questions: [{ id: 'budget_decision', type: 'single', label: 'x' }] },
      answers,
    }) as never;
  it('limit beats points, points beat nothing', () => {
    expect(runBudget(300_000, 5, [], 'developer')).toBe(300_000);
    expect(runBudget(0, 2, [], 'developer')).toBe(80_000);
    expect(runBudget(0, null, [], 'developer')).toBeUndefined();
  });
  it('uses the newest answered raise of the same role; ignores abort, open and foreign ones', () => {
    const a = (v: string) => ({ budget_decision: v });
    expect(runBudget(0, 2, [q(a('budget:100000')), q(a('budget:200000'))], 'developer')).toBe(200_000);
    expect(runBudget(0, 2, [q(a('budget:100000')), q(a('abort'))], 'developer')).toBe(100_000);
    expect(runBudget(0, 2, [q(null)], 'developer')).toBe(80_000);
    expect(runBudget(0, 2, [q(a('budget:100000'), 'reviewer')], 'developer')).toBe(80_000);
    expect(runBudget(0, 2, [{ authorRole: 'developer', question: null, answers: null } as never], 'developer')).toBe(80_000);
  });
  it('hand-over names the budget reason', () => {
    const body = handoverComment('budget', 'Token-Budget: 250 Token verbraucht', { files: [], pushed: true, lastStep: 'Edit a' });
    expect(body).toContain('Token-Budgets gestoppt');
    expect(body).toContain('250 Token verbraucht');
  });
});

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

describe('HIVE-163 agent context stays chronological', () => {
  it('lists comments oldest first, newest last', () => {
    const prompt = task([
      { authorName: 'Erster', body: 'alt' },
      { authorName: 'Zweiter', body: 'mittel' },
      { authorName: 'Dritter', body: 'neu' },
    ].map((c, i) => ({ ...c, id: `c${i}`, authorRole: 'human' })));
    expect(prompt).toContain('# Verlauf (neueste zuletzt)');
    expect(prompt.indexOf('[Erster]')).toBeLessThan(prompt.indexOf('[Zweiter]'));
    expect(prompt.indexOf('[Zweiter]')).toBeLessThan(prompt.indexOf('[Dritter]'));
  });
});

describe('HIVE-60 comment diet', () => {
  const agent = (i: number) => ({ id: `a${i}`, authorRole: 'developer', authorName: 'Dev', body: `Text ${i}\nmehr`, summary: i === 1 ? 'Kurz 1' : null });
  const human = { id: 'h', authorRole: 'human', authorName: 'Sven', body: 'x'.repeat(3000) };

  it('keeps user comments whole and shortens older agent comments', () => {
    const list = [agent(1), human, agent(2), agent(3), agent(4), agent(5), agent(6)];
    const full = fullCommentIds(list);
    expect([...full].sort()).toEqual(['a3', 'a4', 'a5', 'a6', 'h']);
    expect(summaryOf(list[0]!)).toBe('Kurz 1');
    expect(summaryOf(list[2]!)).toBe('Text 2');
    const prompt = task(list as never);
    expect(prompt).toContain('x'.repeat(3000));
    expect(prompt).toContain('Kurzfassung, id a1] Kurz 1');
    expect(prompt).not.toContain('Text 1\nmehr');
  });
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

  it('names the pause by the user as reason, with files and last step', () => {
    const body = handoverComment('stopped', undefined, { files: ['a.ts'], lastStep: 'Edit a.ts', pushed: true }, true);
    expect(body).toContain('angehalten');
    expect(body).toContain('`a.ts`');
    expect(body).toContain('Letzter Schritt: Edit a.ts');
    expect(handoverComment('stopped', undefined, { files: [], pushed: false })).toContain('gestoppt');
  });

  it('adds the interruption hint to the next prompt only after a hand-over comment', () => {
    expect(task([{ authorName: 'x', body: 'hallo' }])).not.toContain('Unterbrochener Lauf');
    const p = task([{ authorName: 'Entwickler', body: 'Übergabe: Der Lauf wurde gestoppt.' }]);
    expect(p).toContain('git log');
    expect(p).toContain('git diff dev...HEAD');
  });
});

describe('systemPrompt', () => {
  it('tells consultant and developer to use CodeGraph before Glob/Grep/Read', () => {
    for (const role of ['consultant', 'developer'] as const) {
      const p = systemPrompt(role, '');
      expect(p).toContain('codegraph_explore');
      expect(p.indexOf('codegraph_explore')).toBeLessThan(p.indexOf('Grep/Read'));
    }
  });

  it('gives all three roles the CodeGraph example and the before-first-Grep rule', () => {
    for (const role of ['consultant', 'developer', 'reviewer'] as const) {
      const p = systemPrompt(role, '');
      expect(p).toContain('BEFORE your first Grep or Glob');
      expect(p).toContain('codegraph_explore("');
    }
  });

  it('HIVE-225: allows db:renumber for the developer without asking', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HM-1-x' });
    expect(p).toContain('pnpm --filter @ab/server db:renumber');
    expect(p).toContain('no permission request needed');
  });

  it('tells the developer to push only the ticket branch', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HM-1-x' });
    expect(p).toContain('git push origin HEAD:HM-1-x');
    expect(p).not.toContain('HEAD:dev');
    expect(p).not.toContain('{{');
  });

  it('HIVE-192: names the exact screenshot call; designer asks for approval only with a PNG', () => {
    const dev = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HIVE-5-x' });
    expect(dev).toContain('gh workflow run update-screenshots.yml --ref dev -f branch=HIVE-5-x');
    const des = systemPrompt('designer', '', { baseBranch: 'dev', ticketBranch: 'HIVE-5-x' });
    expect(des).toContain('only when at least one PNG');
    expect(des).toContain('design/drafts/<TICKET>-<name>.html');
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
    expect(p).toContain('pnpm verify');
    expect(p).toContain('git push origin HEAD:main');
    expect(p).toContain('"Bereit zum Testen"');
    expect(p).not.toContain('{{');
  });

  it('HIVE-255: reviewer and developer prompts name ci_status and forbid curl and gh for other branches', () => {
    for (const role of ['reviewer', 'developer'] as const) {
      const p = systemPrompt(role, '', { baseBranch: 'dev', ticketBranch: 'HIVE-1-x' });
      expect(p).toContain('ci_status');
      expect(p).toContain('nicht curl oder gh');
    }
  });

  it('HIVE-224: reviewer checks the CI of the ticket branch against the base before merging', () => {
    const p = systemPrompt('reviewer', '', { baseBranch: 'main' });
    expect(p).toContain('CI gate');
    expect(p).toContain('not red on main is a defect');
    expect(p.indexOf('CI gate')).toBeLessThan(p.indexOf('git push origin HEAD:main'));
    // the reviewer cannot edit files, so a taken migration number goes back to the developer
    expect(p).not.toContain('fix idx/tag');
  });

  it('HIVE-224: developer leaves CI failures of the base alone and may edit the migration journal', () => {
    const p = systemPrompt('developer', '', { baseBranch: 'dev', ticketBranch: 'HM-1-x' });
    expect(p).toContain('also red on dev is not yours');
    expect(p).toContain('never raise tolerances');
    expect(p).toContain('db:renumber');
    expect(p).not.toContain('{{');
  });

  it('HIVE-161: consultant marks unprovable criteria, reviewer does not block on them', () => {
    expect(systemPrompt('consultant', '')).toContain('Abnahme durch Sven');
    const r = systemPrompt('reviewer', '', { baseBranch: 'main' });
    expect(r).toContain('Abnahme durch Sven');
    expect(r).toContain('Prüfanleitung');
  });
});
