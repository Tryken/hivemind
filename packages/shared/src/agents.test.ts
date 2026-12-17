import { describe, expect, it } from 'vitest';
import {
  answersAsText,
  BUDGET_QUESTION_ID,
  BUDGET_STOP_FACTOR,
  TOKENS_PER_STORY_POINT,
  budgetDecision,
  budgetQuestion,
  budgetStopLimit,
  budgetUsage,
  ticketTokenBudget,
  BoardToolSchemas,
  commandPrefix,
  isPersistentGrantable,
  narrowLegacyCommands,
  onceCommands,
  wantsImages,
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
  configSources,
  renderSystemPrompt,
  resolveAgentConfig,
  permissionQuestion,
  ungrantableReason,
  ticketBranch,
  type AskUserInput,
} from './agents';

describe('agent config', () => {
  it('merges overrides in order and ignores invalid ones', () => {
    const c = mergeAgentConfig(
      DEFAULT_AGENT_CONFIG,
      { developer: { model: 'opus' } },
      { developer: { maxTurns: 10 }, baseBranch: 'main' },
      { consultant: { maxTurns: 'viele' } },
      null,
    );
    expect(c.developer).toMatchObject({ model: 'opus', maxTurns: 10 });
    expect(c.consultant).toEqual(DEFAULT_AGENT_CONFIG.consultant);
    expect(c.baseBranch).toBe('main');
  });

  it('builds ticket branches', () => {
    expect(ticketBranch('HM-14', 'Tunnel zum Rechner: verschlüsseln!')).toBe('HM-14-tunnel-zum-rechner-verschluesseln');
    expect(ticketBranch('HM-1', '???')).toBe('HM-1');
    expect(ticketBranch('HM-2', 'Größe ändern ' + 'x'.repeat(60)).length).toBeLessThanOrEqual(45);
  });
});

describe('question answers', () => {
  const q: AskUserInput = {
    title: 'Rückfrage',
    questions: [
      { id: 'scope', type: 'single', label: 'Worauf?', options: [{ value: 't', label: 'Pro Ticket' }] },
      { id: 'roles', type: 'multi', label: 'Rollen?', options: [{ value: 'c', label: 'Consultant' }] },
      { id: 'note', type: 'text', label: 'Budget?' },
      { id: 'empty', type: 'text', label: 'Leer?' },
    ],
  };
  it('renders answers as text with labels and free text', () => {
    expect(answersAsText(q, { scope: 't', scope_other: 'aber nur Entwickler', roles: ['c', 'x'], note: '80k' })).toBe(
      '- Worauf?: Pro Ticket / aber nur Entwickler\n- Rollen?: Consultant, x\n- Budget?: 80k\n- Leer?: (keine Angabe)',
    );
  });

  it('validates tool inputs', () => {
    expect(BoardToolSchemas['board.set_points'].safeParse({ runId: 'r', points: 5 }).success).toBe(true);
    expect(BoardToolSchemas['board.set_points'].safeParse({ runId: 'r', points: 4 }).success).toBe(false);
    expect(BoardToolSchemas['board.ask_user'].safeParse({ runId: 'r', ...q }).success).toBe(true);
    expect(BoardToolSchemas['board.request_permission'].safeParse({ runId: 'r', command: 'pnpm add zod', reason: 'x' }).success).toBe(true);
    expect(BoardToolSchemas['board.request_permission'].safeParse({ runId: 'r', command: '', reason: 'x' }).success).toBe(false);
  });

  it('derives the command start (program + subcommand)', () => {
    expect(commandPrefix('pnpm add zod -D')).toBe('pnpm add');
    expect(commandPrefix('  pnpm   exec playwright test ')).toBe('pnpm exec');
    expect(commandPrefix('pnpm --filter @ab/local-agent add yaml')).toBe('pnpm --filter @ab/local-agent add');
    expect(commandPrefix('pnpm --filter')).toBe('pnpm --filter');
    expect(commandPrefix('pnpm run build --watch')).toBe('pnpm run build');
    expect(commandPrefix('pnpm run')).toBe('pnpm run');
    expect(commandPrefix('pnpm run -r')).toBe('pnpm run');
    expect(commandPrefix('pnpm -r test')).toBe('pnpm -r test');
    expect(commandPrefix('git checkout main')).toBe('git checkout');
    expect(commandPrefix('node -e process.exit(1)')).toBe('node -e');
    expect(commandPrefix('ls -la')).toBe('ls -la');
    expect(commandPrefix('make')).toBe('make');
    expect(commandPrefix('  ')).toBe('');
  });

  it('never offers approval for chaining, redirection or git push', () => {
    expect(ungrantableReason('pnpm add zod')).toBeNull();
    for (const c of ['a; b', 'a && b', 'a | b', 'a > f', 'a < f', 'a `b`', 'a $(b)', 'git push origin dev'])
      expect(ungrantableReason(c)).not.toBeNull();
  });

  it('builds the permission question with allow and deny', () => {
    const pq = permissionQuestion({ command: 'pnpm add zod', reason: 'Validierung' });
    expect(pq.title).toContain('pnpm add');
    expect(pq.questions[0]!.options!.map((o) => o.value)).toEqual(['once', 'always', 'deny']);
    const exec = permissionQuestion({ command: 'pnpm exec tsc', reason: 'x' });
    expect(exec.questions[0]!.options!.map((o) => o.value)).toEqual(['once', 'deny']);
    expect(DEFAULT_AGENT_CONFIG.developer.commands).toEqual(expect.arrayContaining(['pnpm add', 'pnpm exec playwright']));
  });
});

describe('HIVE-63 narrow approvals', () => {
  it('never persists one-word, exec, dlx, npx, node -e and sh -c', () => {
    for (const c of ['pnpm', 'git', 'pnpm exec tsc', 'pnpm dlx cowsay', 'pnpm -r exec ls', 'npx foo', 'node -e 1', 'sh -c ls', 'bash -c x', 'yarn dlx x', 'python -c 1'])
      expect(isPersistentGrantable(c)).toBe(false);
    for (const c of ['pnpm --filter @ab/local-agent add yaml', 'git checkout main', 'pnpm add zod', 'node script.js'])
      expect(isPersistentGrantable(c)).toBe(true);
  });

  it('allows images by tag or human comment only (HIVE-113)', () => {
    expect(wantsImages(['bild-ansehen'], [])).toBe(true);
    expect(wantsImages([{ name: 'bild-ansehen' }], [])).toBe(true);
    expect(wantsImages(['ui'], [{ authorRole: 'human', body: 'Bitte SCHAU DIR DAS BILD AN.' }])).toBe(true);
    expect(wantsImages(['ui'], [{ authorRole: 'developer', body: 'schau dir das Bild an' }])).toBe(false);
    expect(wantsImages(undefined, [{ authorRole: 'human' }])).toBe(false);
  });

  it('collects once-approvals of a ticket', () => {
    const perm = { question: { permission: { command: 'git restore a' } } };
    expect(
      onceCommands([
        { ...perm, answers: { decision: 'once' } },
        { ...perm, answers: { decision: 'always' } },
        { ...perm, answers: { decision: 'deny' } },
        { ...perm, answers: null },
        { question: null, answers: null },
        { question: { permission: { command: 'x y' } }, answers: { decision: 'allow' } },
      ]),
    ).toEqual(['git restore a', 'x y']);
  });

  it('HIVE-222: a grant used by a failed or stopped run is available again', () => {
    const c = [{ question: { permission: { command: 'git show HEAD:a' } }, answers: { decision: 'once', usedBy: 'r1' } }];
    expect(onceCommands(c, 'r2')).toEqual([]);
    expect(onceCommands(c, 'r2', new Set(['r1']))).toEqual(['git show HEAD:a']);
  });

  it('narrows legacy one-word entries or removes them', () => {
    const r = narrowLegacyCommands(
      ['pnpm test', 'pnpm', 'git', 'make', 'pnpm test'],
      ['pnpm --filter @ab/local-agent add yaml', 'pnpm exec tsc', 'git checkout main', 'git checkout x', 'other thing'],
    );
    expect(r.commands).toEqual(['pnpm test', 'pnpm --filter @ab/local-agent add', 'git checkout']);
    expect(r.narrowed).toEqual({ pnpm: ['pnpm --filter @ab/local-agent add'], git: ['git checkout'] });
    expect(r.removed).toEqual(['make']);
  });
});

describe('HIVE-25 token budget', () => {
  it('derives the budget: explicit limit, else story points, else none', () => {
    expect(ticketTokenBudget(300_000, 5)).toBe(300_000);
    expect(ticketTokenBudget(0, 5)).toBe(5 * TOKENS_PER_STORY_POINT);
    expect(ticketTokenBudget(0, null)).toBeNull();
    expect(ticketTokenBudget(0, 0)).toBeNull();
    expect(ticketTokenBudget(0, undefined)).toBeNull();
  });

  it('stops at 2x budget and counts input and output only', () => {
    expect(budgetStopLimit(100)).toBe(100 * BUDGET_STOP_FACTOR);
    expect(budgetUsage({ inputTokens: 3, outputTokens: 4 })).toBe(7);
  });

  it('asks with multiples and abort; reads the answer back', () => {
    const q = budgetQuestion(100_000, 210_000);
    const opts = q.questions[0]!.options!;
    expect(opts.map((o) => o.value)).toEqual(['budget:150000', 'budget:200000', 'budget:300000', 'abort']);
    expect(q.questions[0]!.id).toBe(BUDGET_QUESTION_ID);
    expect(budgetDecision({ [BUDGET_QUESTION_ID]: 'budget:200000' })).toEqual({ budget: 200_000 });
    expect(budgetDecision({ [BUDGET_QUESTION_ID]: 'abort' })).toEqual({ abort: true });
    expect(budgetDecision({ [BUDGET_QUESTION_ID]: 'abort', [`${BUDGET_QUESTION_ID}_other`]: '1.000.000' })).toEqual({
      budget: 1_000_000,
    });
    expect(budgetDecision({ [`${BUDGET_QUESTION_ID}_other`]: 'viel' })).toBeNull();
    expect(budgetDecision({ [BUDGET_QUESTION_ID]: 'budget:x' })).toBeNull();
    expect(budgetDecision({ [BUDGET_QUESTION_ID]: 'foo' })).toBeNull();
    expect(budgetDecision({})).toBeNull();
  });
});

describe('agents.yaml sources (HIVE-38)', () => {
  const file = {
    baseBranch: 'main',
    developer: { model: 'opus', prompt: 'Datei', tools: ['Read'], commands: ['pnpm test'], maxTurns: 5 },
    reviewer: { model: 'haiku' },
  };
  const project = { developer: { model: 'sonnet', commands: ['pnpm lint'] }, baseBranch: 'release' };

  it('orders default < file < project for models, prompts, tools, commands and baseBranch', () => {
    const c = resolveAgentConfig(file, project);
    expect(c.developer).toMatchObject({ model: 'sonnet', prompt: 'Datei', tools: ['Read'], commands: ['pnpm lint'], maxTurns: 5 });
    expect(c.reviewer.model).toBe('haiku');
    expect(c.consultant).toEqual(DEFAULT_AGENT_CONFIG.consultant);
    expect(c.baseBranch).toBe('release');
    expect(resolveAgentConfig(file).baseBranch).toBe('main');
    expect(resolveAgentConfig().baseBranch).toBe('dev');
  });

  it('never lets the file switch on autoMerge', () => {
    const c = resolveAgentConfig({ developer: { autoMerge: true } }, { reviewer: { autoMerge: true } });
    expect(c.developer.autoMerge).toBe(false);
    expect(c.reviewer.autoMerge).toBe(false);
  });

  it('names the source of every value', () => {
    const s = configSources(file, project);
    expect(s['developer.model']).toBe('project');
    expect(s['developer.prompt']).toBe('file');
    expect(s['developer.maxTurns']).toBe('file');
    expect(s['reviewer.model']).toBe('file');
    expect(s['consultant.model']).toBe('default');
    expect(s.baseBranch).toBe('project');
    expect(configSources(file).baseBranch).toBe('file');
    expect(configSources(undefined, undefined).baseBranch).toBe('default');
    expect(configSources('kaputt', 42)['developer.model']).toBe('default');
  });

  it('renders the system prompt', () => {
    expect(renderSystemPrompt('diff origin/{{BASE}} und {{BASE}}', 'main', '')).toBe('diff origin/main und main');
    expect(renderSystemPrompt('x', 'main', '  Regel  ')).toBe('x\n\nProject rules:\nRegel');
  });

  it('accepts the agents.file tool call', () => {
    expect(BoardToolSchemas['agents.file'].safeParse({ runId: 'r', status: 'missing' }).success).toBe(true);
    expect(BoardToolSchemas['agents.file'].safeParse({ runId: 'r', status: 'weird' }).success).toBe(false);
  });
});
