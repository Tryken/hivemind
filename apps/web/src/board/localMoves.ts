/**
 * HIVE-95: tickets the user just moved by hand. dnd-kit already animated the drop, so the card must not play
 * the layout animation again when the optimistic update or the server event changes its position.
 * Moves by agents or other users never get marked and keep animating.
 */
const marked = new Map<string, ReturnType<typeof setTimeout>>();

export const LOCAL_MOVE_MS = 1500;

export function markLocalMove(ticketId: string): void {
  const old = marked.get(ticketId);
  if (old) clearTimeout(old);
  marked.set(
    ticketId,
    setTimeout(() => marked.delete(ticketId), LOCAL_MOVE_MS),
  );
}

export const isLocalMove = (ticketId: string): boolean => marked.has(ticketId);

export function clearLocalMoves(): void {
  for (const t of marked.values()) clearTimeout(t);
  marked.clear();
}
