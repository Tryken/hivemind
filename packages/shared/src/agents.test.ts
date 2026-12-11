import { describe, expect, it } from 'vitest';
import {
  answersAsText,
  BoardToolSchemas,
  commandPrefix,
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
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
    expect(commandPrefix('ls -la')).toBe('ls');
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
    expect(pq.questions[0]!.options!.map((o) => o.value)).toEqual(['allow', 'deny']);
    expect(DEFAULT_AGENT_CONFIG.developer.commands).toEqual(expect.arrayContaining(['pnpm add', 'pnpm exec playwright']));
  });
});
