import { describe, expect, it } from 'vitest';
import type { Board, Ticket } from '@ab/shared';
import {
  appendPage,
  applyMove,
  dropTarget,
  filterByType,
  filterByEpic,
  filterBoard,
  hasOlderComments,
  hasTags,
  hiddenIn,
  patchBoard,
  patchTicketDetail,
  prependComments,
  suggestKey,
  ticketsIn,
  upsertTicket,
} from './logic';

const t = (id: string, columnId: string, position: number, extra: Partial<Ticket> = {}): Ticket => ({
  id,
  projectId: 'p',
  key: `CBS-${id}`,
  number: Number(id),
  columnId,
  position,
  title: id,
  description: '',
  type: 'story',
  priority: 2,
  storyPoints: null,
  assignedRole: null,
  commentCount: 0,
  tags: [],
  systemTags: [],
  createdAt: '',
  updatedAt: '',
  ...extra,
});

describe('filterByEpic (HIVE-186)', () => {
  const withEpics = (): Board => ({
    ...board(),
    tickets: [
      t('1', 'c1', 0, { epicId: 'e1' }),
      t('2', 'c1', 1, { epicId: 'e2' }),
      t('3', 'c1', 2, { epicId: null }),
      t('4', 'c1', 3),
    ],
  });
  it('returns the same board without selection', () => {
    const b = withEpics();
    expect(filterByEpic(b, [])).toBe(b);
  });
  it('keeps tickets of one epic', () => {
    expect(filterByEpic(withEpics(), ['e1']).tickets.map((x) => x.id)).toEqual(['1']);
  });
  it('combines several epics with OR and drops tickets without epic', () => {
    expect(filterByEpic(withEpics(), ['e1', 'e2']).tickets.map((x) => x.id)).toEqual(['1', '2']);
  });
});

describe('filterByType (HIVE-30)', () => {
  const mixed = (): Board => {
    const b = board();
    return { ...b, tickets: [t('1', 'c1', 0), t('2', 'c1', 1, { type: 'bug' })] };
  };
  it('returns the same board for "all"', () => {
    const b = mixed();
    expect(filterByType(b, 'all')).toBe(b);
  });
  it('keeps only the chosen type', () => {
    expect(filterByType(mixed(), 'bug').tickets.map((x) => x.id)).toEqual(['2']);
    expect(filterByType(mixed(), 'story').tickets.map((x) => x.id)).toEqual(['1']);
  });
  it('yields an empty list when nothing matches', () => {
    const b = { ...mixed(), tickets: [t('1', 'c1', 0)] };
    expect(filterByType(b, 'bug').tickets).toEqual([]);
  });
});
export const board = (): Board => ({
  project: {
    id: 'p',
    key: 'CBS',
    name: 'Cozy',
    paused: false,
    machineId: null,
    repoPath: null,
    maxParallelAgents: 1,
    runLocation: 'local',
    createdAt: '',
  },
  columns: [
    { id: 'a', projectId: 'p', name: 'Neu', position: 0, triggerRole: 'consultant', queuePriority: 0, agentLimit: null },
    { id: 'b', projectId: 'p', name: 'Bereit', position: 1, triggerRole: null, queuePriority: 1, agentLimit: null },
  ],
  tickets: [t('1', 'a', 0), t('2', 'a', 1), t('3', 'a', 2), t('4', 'b', 0)],
});
const keys = (b: Board, col: string) => ticketsIn(b, col).map((x) => x.id);

describe('appendPage', () => {
  it('merges a page without duplicates and lowers the hidden count', () => {
    const b = { ...board(), hidden: { b: 3 } };
    expect(hiddenIn(board(), 'b')).toBe(0);
    const next = appendPage(b, 'b', [t('5', 'b', 1), t('4', 'b', 0)]);
    expect(keys(next, 'b')).toEqual(['4', '5']);
    expect(hiddenIn(next, 'b')).toBe(1);
    expect(hiddenIn(appendPage(next, 'b', [t('6', 'b', 2), t('7', 'b', 3)]), 'b')).toBe(0);
  });
});

describe('applyMove', () => {
  it('reorders within a column', () => {
    expect(keys(applyMove(board(), '3', 'a', 0), 'a')).toEqual(['3', '1', '2']);
    expect(keys(applyMove(board(), '1', 'a', 5), 'a')).toEqual(['2', '3', '1']);
  });

  it('moves across columns and closes the gap', () => {
    const b = applyMove(board(), '1', 'b', 0);
    expect(keys(b, 'a')).toEqual(['2', '3']);
    expect(keys(b, 'b')).toEqual(['1', '4']);
    expect(b.tickets.find((x) => x.id === '2')!.position).toBe(0);
  });

  it('ignores unknown tickets', () => {
    const b = board();
    expect(applyMove(b, 'x', 'a', 0)).toBe(b);
  });
});

describe('drop target', () => {
  it('maps cards and columns to positions', () => {
    expect(dropTarget(board(), '2')).toEqual({ columnId: 'a', position: 1 });
    expect(dropTarget(board(), 'b')).toEqual({ columnId: 'b', position: 1 });
    expect(dropTarget(board(), 'nope')).toBeNull();
  });
});

describe('live patches', () => {
  it('upserts and deletes tickets of this project only', () => {
    expect(patchBoard(board(), { name: 'ticket.upserted', data: t('5', 'b', 1) }).tickets).toHaveLength(5);
    expect(
      patchBoard(board(), { name: 'ticket.upserted', data: t('1', 'a', 0, { title: 'neu' }) }).tickets[0]!.title,
    ).toBe('neu');
    expect(upsertTicket(board(), t('9', 'a', 0, { projectId: 'other' })).tickets).toHaveLength(4);
    // HIVE-3: archived tickets leave the board
    expect(upsertTicket(board(), t('1', 'a', 0, { archivedAt: '2026-01-01T00:00:00Z' })).tickets).toHaveLength(3);
    expect(patchBoard(board(), { name: 'ticket.deleted', data: { id: '1', projectId: 'p' } }).tickets).toHaveLength(3);
    expect(patchBoard(board(), { name: 'ticket.deleted', data: { id: '1', projectId: 'x' } }).tickets).toHaveLength(4);
  });

  it('applies reorders, columns and project changes', () => {
    const r = patchBoard(board(), {
      name: 'tickets.reordered',
      data: { projectId: 'p', positions: [{ id: '1', columnId: 'b', position: 3 }] },
    });
    expect(r.tickets[0]).toMatchObject({ columnId: 'b', position: 3 });
    expect(patchBoard(board(), { name: 'tickets.reordered', data: { projectId: 'x', positions: [] } })).toEqual(
      board(),
    );
    const col = { id: 'c', projectId: 'p', name: 'Review', position: 0, triggerRole: null, queuePriority: 0, agentLimit: null };
    expect(patchBoard(board(), { name: 'column.upserted', data: col }).columns.map((c) => c.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
    expect(patchBoard(board(), { name: 'column.upserted', data: { ...col, projectId: 'x' } }).columns).toHaveLength(2);
    expect(patchBoard(board(), { name: 'column.deleted', data: { id: 'b', projectId: 'p' } }).columns).toHaveLength(1);
    expect(patchBoard(board(), { name: 'column.deleted', data: { id: 'b', projectId: 'x' } }).columns).toHaveLength(2);
    const project = { ...board().project, name: 'Neu' };
    expect(patchBoard(board(), { name: 'project.upserted', data: project }).project.name).toBe('Neu');
    expect(patchBoard(board(), { name: 'project.upserted', data: { ...project, id: 'x' } }).project.name).toBe('Cozy');
    const b = board();
    expect(
      patchBoard(b, {
        name: 'comment.created',
        data: {
          id: 'c',
          ticketId: '1',
          authorRole: 'human',
          authorName: 's',
          body: 'x',
          createdAt: '',
          projectId: 'p',
        },
      }),
    ).toBe(b);
  });

  it('patches an open ticket detail', () => {
    const d = { ticket: t('1', 'a', 0), comments: [], attachments: [] };
    expect(patchTicketDetail(d, { name: 'ticket.upserted', data: t('1', 'b', 0) }).ticket.columnId).toBe('b');
    const c = {
      id: 'c',
      ticketId: '1',
      authorRole: 'developer' as const,
      authorName: 'Entwickler',
      body: 'fertig',
      createdAt: '',
      projectId: 'p',
    };
    const withComment = patchTicketDetail(d, { name: 'comment.created', data: c });
    expect(withComment.comments).toEqual([
      { id: 'c', ticketId: '1', authorRole: 'developer', authorName: 'Entwickler', body: 'fertig', createdAt: '' },
    ]);
    expect(patchTicketDetail(withComment, { name: 'comment.created', data: c })).toBe(withComment);
    expect(patchTicketDetail(d, { name: 'ticket.upserted', data: t('2', 'a', 0) })).toBe(d);
  });
});

describe('comment pages', () => {
  const mk = (id: string) => ({
    id,
    ticketId: '1',
    authorRole: 'human' as const,
    authorName: 'a',
    body: id,
    createdAt: '',
  });
  it('prepends older comments without duplicates and knows when more exist', () => {
    const d = { ticket: { ...t('1', 'a', 0), commentCount: 3 }, comments: [mk('c')], attachments: [] };
    expect(hasOlderComments(d)).toBe(true);
    const next = prependComments(d, [mk('a'), mk('b'), mk('c')]);
    expect(next.comments.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(hasOlderComments(next)).toBe(false);
  });
});

describe('suggestKey', () => {
  it('derives a readable key', () => {
    expect(suggestKey('Cozy Business Spiel')).toBe('CBS');
    expect(suggestKey('Hivemind')).toBe('HIVE');
    expect(suggestKey('3D Karten')).toBe('P3K');
    expect(suggestKey('  ')).toBe('');
  });
});

describe('tag filter (HIVE-22)', () => {
  it('matches custom and system tags with AND, case-insensitive', () => {
    const a = t('1', 'c1', 0, { tags: ['ui', 'bug'], systemTags: ['Rückfrage'] });
    expect(hasTags(a, ['UI', 'rückfrage'])).toBe(true);
    expect(hasTags(a, ['ui', 'api'])).toBe(false);
    expect(hasTags(a, [])).toBe(true);
  });

  it('keeps the board without a filter and drops non-matching cards', () => {
    const b = board();
    expect(filterBoard(b, undefined, [])).toBe(b);
    const tagged = { ...b, tickets: b.tickets.map((x, i) => (i === 0 ? { ...x, tags: ['ui'] } : x)) };
    const f = filterBoard(tagged, undefined, ['ui']);
    expect(f.tickets.map((x) => x.id)).toEqual([tagged.tickets[0]!.id]);
    expect(f.hidden).toEqual({});
  });

  it('adds server matches beyond the loaded page once, the live copy wins', () => {
    const b = board();
    const live = { ...b.tickets[0]!, tags: ['ui'] };
    const far = t('99', b.columns[0]!.id, 500, { tags: ['ui'] });
    const f = filterBoard({ ...b, tickets: [live, ...b.tickets.slice(1)] }, { ...b, tickets: [far, { ...live, tags: [] }] }, ['ui']);
    expect(f.tickets.map((x) => x.id).sort()).toEqual([live.id, far.id].sort());
  });
});
