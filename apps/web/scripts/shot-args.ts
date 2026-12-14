/** HIVE-113: argument parser of `pnpm --filter @ab/web shot` (pure, no imports, so node and vitest both load it). */
export const SHOT_PAGES = ['login', '2fa', 'board', 'settings', 'machines', 'ticket-detail'] as const;
export const SHOT_VIEWPORTS = ['handy', 'desktop'] as const;
export const SHOT_STATES = ['leer', 'fehler', 'laden'] as const;

export type ShotPage = (typeof SHOT_PAGES)[number];
export type ShotViewport = (typeof SHOT_VIEWPORTS)[number];
export type ShotState = (typeof SHOT_STATES)[number];

export interface ShotArgs {
  page: ShotPage;
  viewport: ShotViewport;
  state?: ShotState;
  /** file name without folder, e.g. board-handy-leer */
  name: string;
}

export type ParsedShot = { ok: true; args: ShotArgs } | { ok: false; error: string };

const list = (v: readonly string[]) => v.join(', ');

export function parseShotArgs(argv: string[]): ParsedShot {
  let page: string | undefined;
  let viewport = 'desktop';
  let state: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--viewport' || a === '--zustand') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) return { ok: false, error: `Wert für ${a} fehlt` };
      if (a === '--viewport') viewport = v;
      else state = v;
    } else if (a.startsWith('--')) {
      return { ok: false, error: `Unbekannte Option ${a}. Gültig: --viewport (${list(SHOT_VIEWPORTS)}), --zustand (${list(SHOT_STATES)})` };
    } else if (page === undefined) page = a;
    else return { ok: false, error: `Nur eine Seite erlaubt, gefunden: ${page} und ${a}` };
  }
  if (page === undefined || !(SHOT_PAGES as readonly string[]).includes(page))
    return { ok: false, error: `Unbekannte Seite ${page ?? '(keine)'}. Gültige Seiten: ${list(SHOT_PAGES)}` };
  if (!(SHOT_VIEWPORTS as readonly string[]).includes(viewport))
    return { ok: false, error: `Unbekannter Viewport ${viewport}. Gültige Werte: ${list(SHOT_VIEWPORTS)}` };
  if (state !== undefined && !(SHOT_STATES as readonly string[]).includes(state))
    return { ok: false, error: `Unbekannter Zustand ${state}. Gültige Werte: ${list(SHOT_STATES)}` };
  const name = [page, viewport === 'desktop' ? undefined : viewport, state].filter(Boolean).join('-');
  return { ok: true, args: { page: page as ShotPage, viewport: viewport as ShotViewport, state: state as ShotState | undefined, name } };
}
