/** HIVE-251: a question whose run is over or that a newer question replaced is closed with `{ expired: <reason> }`. */
export const EXPIRED_KEY = 'expired';
export type ExpiryReason = 'run_ended' | 'superseded';

export const isExpiredAnswer = (answers: unknown): boolean =>
  !!answers && typeof answers === 'object' && EXPIRED_KEY in (answers as Record<string, unknown>);

/** Text of the 409 when someone answers a question that expired; names the reason and the next step. */
export function expiredQuestionText(answers: unknown): string {
  const reason = (answers as Record<string, unknown> | null)?.[EXPIRED_KEY];
  const why =
    reason === 'superseded'
      ? 'Der Agent hat inzwischen eine neuere Rückfrage gestellt.'
      : 'Der Lauf, der die Frage gestellt hat, ist beendet.';
  return `Diese Rückfrage ist verfallen. ${why} Schreibe deine Antwort als Kommentar ans Ticket und starte den Agenten neu oder verschiebe das Ticket in seine Spalte.`;
}
