import type { Board, BoardEvent, Column, Comment, Notification, Ticket, TicketDetail, TicketType } from '@ab/shared';

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

export type TypeFilter = 'all' | TicketType;

/** HIVE-30: view of the board with only tickets of one type; 'all' returns the same object. */
export const filterByType = (board: Board, filter: TypeFilter): Board =>
  filter === 'all' ? board : { ...board, tickets: board.tickets.filter((t) => (t.type ?? 'story') === filter) };

/** HIVE-186: only tickets of the chosen epics (OR, a ticket has one epic); no selection returns the same object. */
export const filterByEpic = (board: Board, epicIds: string[]): Board =>
  epicIds.length === 0
    ? board
    : { ...board, tickets: board.tickets.filter((t) => !!t.epicId && epicIds.includes(t.epicId)) };

export const ticketsIn =(board: Board, columnId: string): Ticket[] =>
  board.tickets.filter((t) => t.columnId === columnId).sort(byPosition);

/** HIVE-57: the column right of `columnId` in board order, or undefined for the last one. */
export function nextColumn(columns: Column[], columnId: string): Column | undefined {
  const sorted = [...columns].sort(byPosition);
  const i = sorted.findIndex((c) => c.id === columnId);
  return i >= 0 ? sorted[i + 1] : undefined;
}

/** Same algorithm as the server's moveTicket, so the optimistic state matches the confirmed one. */
export function applyMove(board: Board, ticketId: string, columnId: string, position: number): Board {
  const moving = board.tickets.find((t) => t.id === ticketId);
  if (!moving) return board;
  const source = ticketsIn(board, moving.columnId).filter((t) => t.id !== ticketId);
  const target = moving.columnId === columnId ? source : ticketsIn(board, columnId);
  const index = Math.max(0, Math.min(position, target.length));
  const nextTarget = [...target.slice(0, index), { ...moving, columnId }, ...target.slice(index)];
  const positions = new Map<string, { columnId: string; position: number }>();
  source.forEach((t, i) => positions.set(t.id, { columnId: t.columnId, position: i }));
  nextTarget.forEach((t, i) => positions.set(t.id, { columnId, position: i }));
  return { ...board, tickets: board.tickets.map((t) => (positions.has(t.id) ? { ...t, ...positions.get(t.id)! } : t)) };
}

export function upsertTicket(board: Board, ticket: Ticket): Board {
  if (ticket.projectId !== board.project.id) return board;
  // HIVE-3: archived tickets leave every column
  if (ticket.archivedAt) return { ...board, tickets: board.tickets.filter((t) => t.id !== ticket.id) };
  const exists = board.tickets.some((t) => t.id === ticket.id);
  return {
    ...board,
    tickets: exists ? board.tickets.map((t) => (t.id === ticket.id ? ticket : t)) : [...board.tickets, ticket],
  };
}

/** HIVE-22: ticket carries every wanted tag (custom or system, case-insensitive). */
export const hasTags = (t: Pick<Ticket, 'tags' | 'systemTags'>, wanted: string[]): boolean => {
  const own = new Set([...t.tags, ...t.systemTags].map((x) => x.toLowerCase()));
  return wanted.every((w) => own.has(w.toLowerCase()));
};

/**
 * HIVE-22: board under a tag filter. The live cache wins; matches the server found beyond the loaded page
 * (`filtered`) are added; every card is re-checked so live tag changes drop or add cards at once.
 */
export function filterBoard(board: Board, filtered: Board | undefined, wanted: string[]): Board {
  if (!wanted.length) return board;
  const known = new Set(board.tickets.map((t) => t.id));
  const extra = (filtered?.tickets ?? []).filter((t) => !known.has(t.id));
  return { ...board, tickets: [...board.tickets, ...extra].filter((t) => hasTags(t, wanted)), hidden: {} };
}

const upsertColumn =(board: Board, column: Column): Board => {
  if (column.projectId !== board.project.id) return board;
  const rest = board.columns.filter((c) => c.id !== column.id);
  return { ...board, columns: [...rest, column].sort(byPosition) };
};

/** Patches a cached board with a live event (F-41); unrelated events return the same object. */
export function patchBoard(board: Board, event: BoardEvent): Board {
  switch (event.name) {
    case 'ticket.upserted':
      return upsertTicket(board, event.data);
    case 'ticket.deleted':
      return event.data.projectId === board.project.id
        ? { ...board, tickets: board.tickets.filter((t) => t.id !== event.data.id) }
        : board;
    case 'tickets.reordered': {
      if (event.data.projectId !== board.project.id) return board;
      const pos = new Map(event.data.positions.map((p) => [p.id, p]));
      return { ...board, tickets: board.tickets.map((t) => (pos.has(t.id) ? { ...t, ...pos.get(t.id)! } : t)) };
    }
    case 'column.upserted':
      return upsertColumn(board, event.data);
    case 'column.deleted':
      return event.data.projectId === board.project.id
        ? { ...board, columns: board.columns.filter((c) => c.id !== event.data.id) }
        : board;
    case 'project.upserted':
      return event.data.id === board.project.id ? { ...board, project: event.data } : board;
    default:
      return board;
  }
}

export function patchTicketDetail(detail: TicketDetail, event: BoardEvent): TicketDetail {
  if (event.name === 'ticket.upserted' && event.data.id === detail.ticket.id) return { ...detail, ticket: event.data };
  if (
    event.name === 'comment.created' &&
    event.data.ticketId === detail.ticket.id &&
    !detail.comments.some((c) => c.id === event.data.id)
  ) {
    const { projectId: _p, ...comment } = event.data;
    return { ...detail, comments: [...detail.comments, comment] };
  }
  if (event.name === 'comment.updated' && event.data.ticketId === detail.ticket.id) {
    const { projectId: _p, ...comment } = event.data;
    return { ...detail, comments: detail.comments.map((c) => (c.id === comment.id ? comment : c)) };
  }
  return detail;
}

/** Older comments go in front; duplicates are skipped. */
export function prependComments(detail: TicketDetail, page: Comment[]): TicketDetail {
  const known = new Set(detail.comments.map((c) => c.id));
  return { ...detail, comments: [...page.filter((c) => !known.has(c.id)), ...detail.comments] };
}

export const hasOlderComments = (detail: TicketDetail): boolean => detail.comments.filter((c) => !c.deletedAt).length < detail.ticket.commentCount;

/** Merges a loaded page of a long column and lowers its hidden counter. */
export function appendPage(board: Board, columnId: string, page: Ticket[]): Board {
  const known = new Set(board.tickets.map((t) => t.id));
  const fresh = page.filter((t) => !known.has(t.id));
  const left = Math.max(0, (board.hidden?.[columnId] ?? 0) - page.length);
  return { ...board, tickets: [...board.tickets, ...fresh], hidden: { ...board.hidden, [columnId]: left } };
}

export const hiddenIn = (board: Board, columnId: string): number => board.hidden?.[columnId] ?? 0;

/** HIVE-100: ticket count shown in a tab, including tickets not loaded yet (`hiddenIn`). */
export const columnCount = (board: Board, columnId: string): number =>
  ticketsIn(board, columnId).length + hiddenIn(board, columnId);

/** HIVE-100: index of the active column, clamped to the existing columns (a deleted column falls back). */
export function activeColumnIndex(columns: Column[], activeId: string | null): number {
  const i = columns.findIndex((c) => c.id === activeId);
  return i < 0 ? 0 : i;
}

/** HIVE-100: index after a swipe. dx < 0 (finger moves left) goes forward; mostly vertical or short moves stay. */
export function swipeTarget(index: number, count: number, dx: number, dy: number, threshold = 48): number {
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.5) return index;
  return Math.max(0, Math.min(count - 1, index + (dx < 0 ? 1 : -1)));
}

/** Where a dragged card lands: over a card → that card's slot; over a column → its end. */
export function dropTarget(board: Board, overId: string): { columnId: string; position: number } | null {
  const overTicket = board.tickets.find((t) => t.id === overId);
  if (overTicket) return { columnId: overTicket.columnId, position: overTicket.position };
  const column = board.columns.find((c) => c.id === overId);
  return column ? { columnId: column.id, position: ticketsIn(board, column.id).length } : null;
}

/** "Cozy Business" → "CB", "Hustle Town" → "HT", single word → first 4 letters. */
export function suggestKey(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  const key =
    words.length === 1
      ? words[0]!.slice(0, 4)
      : words
          .map((w) => w[0])
          .join('')
          .slice(0, 6);
  return /^[A-Z]/.test(key) ? key : `P${key}`.slice(0, 6);
}

/** Bell list: new entries on top, read events flip the flag. */
export function patchNotifications(list: Notification[], event: BoardEvent): Notification[] {
  if (event.name === 'notification.created')
    return list.some((n) => n.id === event.data.id) ? list : [event.data, ...list];
  if (event.name === 'notifications.read') {
    const ids = event.data.ids;
    return list.map((n) => (ids === 'all' || ids.includes(n.id) ? { ...n, read: true } : n));
  }
  return list;
}
