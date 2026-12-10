export const PERF_KEY = 'PERF';
export const TICKET_COUNT = 2000;
export const COMMENT_COUNT = 500;

/** Deterministischer PRNG (mulberry32), kein Math.random. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE_TIME = Date.UTC(2026, 0, 1);
const WORDS = ['Login', 'Board', 'Filter', 'Export', 'Suche', 'Panel', 'Cache', 'Queue', 'Tunnel', 'Theme', 'Bild', 'Liste'];
const VERBS = ['Fehler beheben', 'verbessern', 'prüfen', 'erweitern', 'aufräumen', 'dokumentieren'];

export interface SeedTicket {
  number: number;
  columnIndex: number;
  position: number;
  title: string;
  description: string;
  priority: number;
  storyPoints: number | null;
  createdAt: Date;
}
export interface SeedComment {
  ticketIndex: number;
  body: string;
  createdAt: Date;
}

/** Verteilung über `columns` Spalten, dichte Positionen je Spalte. */
export function generate(columns: number, seed = 20260101): { tickets: SeedTicket[]; comments: SeedComment[] } {
  const rnd = mulberry32(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const counts = new Array<number>(columns).fill(0);
  const tickets: SeedTicket[] = [];
  for (let i = 0; i < TICKET_COUNT; i++) {
    // Gewichtet: frühe Spalten sind voller, jede Spalte bekommt Tickets.
    const columnIndex = i < columns ? i : Math.min(columns - 1, Math.floor(Math.pow(rnd(), 1.4) * columns));
    tickets.push({
      number: i + 1,
      columnIndex,
      position: counts[columnIndex]!++,
      title: `${pick(WORDS)} ${pick(VERBS)} (${i + 1})`,
      description: `Testticket ${i + 1}. ${pick(WORDS)} und ${pick(WORDS)} betroffen.\n\n- Schritt ${1 + Math.floor(rnd() * 5)}\n- Schritt ${6 + Math.floor(rnd() * 5)}`,
      priority: 1 + Math.floor(rnd() * 4),
      storyPoints: rnd() < 0.3 ? null : pick([1, 2, 3, 5, 8]),
      createdAt: new Date(BASE_TIME + i * 60_000),
    });
  }
  const comments: SeedComment[] = [];
  for (let i = 0; i < COMMENT_COUNT; i++) {
    comments.push({
      ticketIndex: Math.floor(rnd() * TICKET_COUNT),
      body: `Kommentar ${i + 1}: ${pick(WORDS)} ${pick(VERBS)}.`,
      createdAt: new Date(BASE_TIME + TICKET_COUNT * 60_000 + i * 1000),
    });
  }
  return { tickets, comments };
}
