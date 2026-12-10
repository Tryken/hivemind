import { describe, expect, it } from 'vitest';
import {
  answersAsText,
  BoardToolSchemas,
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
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
  });
});
