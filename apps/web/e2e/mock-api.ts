import type { Page } from '@playwright/test';
import { configSources, resolveAgentConfig } from '@ab/shared';

/** HIVE-113: mock API shared by visual.spec.ts and the `shot` script (e2e/shot.shot.ts). */
const now = '2026-12-01T10:00:00.000Z';
const project = {
  id: 'p1',
  key: 'HIVE',
  name: 'Hivemind',
  paused: false,
  machineId: null,
  repoPath: null,
  maxParallelAgents: 2,
  runLocation: 'machine',
  createdAt: now,
};
const columns = [
  { id: 'c1', projectId: 'p1', name: 'Bereit', position: 0, triggerRole: null },
  { id: 'c2', projectId: 'p1', name: 'In Arbeit', position: 1, triggerRole: 'developer' },
  { id: 'c3', projectId: 'p1', name: 'Fertig', position: 2, triggerRole: null },
];
const ticket = (n: number, columnId: string, title: string) => ({
  id: `t${n}`,
  projectId: 'p1',
  key: `HIVE-${n}`,
  number: n,
  columnId,
  position: n,
  title,
  description: 'Beschreibung des Tickets.',
  priority: 2,
  storyPoints: 3,
  assignedRole: null,
  commentCount: 0,
  tags: [],
  systemTags: [],
  createdAt: now,
  updatedAt: now,
});
// HIVE-150: the board card shows a dependency as the "wartet auf <blocker>" line (from blockedBy), not as a wait-reason line
const tickets = [
  { ...ticket(1, 'c1', 'Login prüfen'), blockedBy: [{ id: 't12', key: 'HIVE-12', title: 'Vorgänger', done: false }] },
  ticket(2, 'c2', 'Board gestalten'),
  ticket(3, 'c3', 'Tokens ergänzen'),
];

export interface MockOptions {
  /** HIVE-131: board with a backlog column and drafts */
  backlog?: boolean;
  signedIn: boolean;
  mfa?: boolean;
  /** answers /auth/me with role admin (server settings are admin only) */
  admin?: boolean;
  /** leer: no tickets, fehler: data requests fail with 500, laden: data requests never answer */
  state?: 'leer' | 'fehler' | 'laden' | 'viel';
  /** HIVE-144: HIVE-1 has an open question and 40 comments; hoch = twelve questions */
  rueckfrage?: 'normal' | 'hoch';
  /** HIVE-153: HIVE-1 hat einen eigenen und einen Agenten-Kommentar; fehler = Löschen schlägt fehl */
  kommentare?: 'normal' | 'fehler';
  /** HIVE-179: HIVE-1 hat einen Kommentar mit zwei Screenshot-Vorschaubildern */
  screenshots?: boolean;
  /** HIVE-125: HIVE-3 liegt in „Bereit zum Testen“ und hat Akzeptanzkriterien (einer abgehakt) */
  abnahme?: boolean;
  /** HIVE-125: nur die Abnahme-Anfrage (Ticket-Detail von HIVE-3) schlägt fehl */
  abnahmeFehler?: boolean;
  /** HIVE-191: HIVE-1 has two image attachments. */
  bilder?: boolean;
  /** HIVE-141: ISO expiry date of the mocked GitHub token; default none */
  tokenExpiresAt?: string;
  /** HIVE-132: CI of the ticket branches; leer = no runs, nicht-verbunden = no GitHub link */
  ci?: 'normal' | 'leer' | 'nicht-verbunden';
  /** HIVE-128: Releases page state; default = ready to release */
  releases?: 'normal' | 'blockiert' | 'laeuft';
  /** HIVE-129: one online machine with reported health */
  machines?: boolean;
  /** HIVE-215: setup chat of one agent with an open proposal and two versions */
  einrichtung?: boolean;
  /** HIVE-152: archive view lists archived tickets */
  archiv?: boolean;
  /** HIVE-165: design page drafts */
  design?: 'liste' | 'leer';
  /** HIVE-212: agent library lists agents (state leer = none, fehler = request fails) */
  bibliothek?: boolean;
}

const libAgent = (id: string, name: string, builtinRole: string | null, projectCount: number, runLocation: 'local' | 'server') => ({
  id,
  name,
  builtinRole,
  basePrompt: '',
  modelRule: { model: 'sonnet', modelTiers: [] },
  permissions: { tools: [], commands: [], maxTurns: 40, maxTokensPerTicket: 0 },
  runLocation,
  slotReserve: 0,
  slotMax: null,
  projectCount,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
});
const libraryAgents = [
  libAgent('a1', 'Entwickler', 'developer', 3, 'local'),
  libAgent('a2', 'Reviewer', 'reviewer', 3, 'local'),
  libAgent('a3', 'Orchestrator', 'orchestrator', 1, 'server'),
  libAgent('a4', 'Doku-Pfleger', null, 0, 'server'),
];

const testColumn = { id: 'c4', projectId: 'p1', name: 'Bereit zum Testen', position: 3, triggerRole: null };
const abnahmeTicket = {
  ...ticket(3, 'c4', 'Tokens ergänzen'),
  description: '## Ziel\nTokens.\n\n## Akzeptanzkriterien\n- [ ] Tokens sind sichtbar\n- [ ] Dunkles Theme passt\n- [ ] Doku ist aktualisiert\n',
  acceptance: { 'Tokens sind sichtbar': 'checked' },
  blockedBy: [],
};

/** viel: one very long column plus filled neighbours (HIVE-145) */
const perColumn = new Map<string, number>();
const manyTickets = [
  ...Array.from({ length: 60 }, (_, i) => ticket(100 + i, 'c1', `Lange Spalte ${i + 1}`)),
  ...Array.from({ length: 15 }, (_, i) => ticket(200 + i, 'c2', `Arbeit ${i + 1}`)),
  ...tickets,
]
  // same order as before, but positions are the index in the column, as the server sends them (a drop uses them as index)
  .sort((a, b) => a.position - b.position)
  .map((t) => {
    const position = perColumn.get(t.columnId) ?? 0;
    perColumn.set(t.columnId, position + 1);
    return { ...t, position };
  });

/** Mocks the API; everything unknown answers with an empty list so pages render their empty state. */
export async function mockApi(page: Page, opts: MockOptions) {
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.route((u) => u.pathname.startsWith('/api/'), (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/auth/status') return json({ setupRequired: false });
    if (path === '/auth/me')
      return opts.signedIn
        ? json({ username: 'sven', totpEnabled: true, role: opts.admin ? 'admin' : 'owner' })
        : json({ message: 'Nicht angemeldet' }, 401);
    if (path === '/auth/login') return json({ mfaRequired: opts.mfa ?? false });
    if (opts.bibliothek && path === '/agents' && route.request().method() === 'GET' && opts.state !== 'fehler' && opts.state !== 'laden')
      return json(opts.state === 'leer' ? [] : libraryAgents);
    // HIVE-213: agent detail page (agent + prompt versions)
    if (opts.bibliothek && opts.state !== 'fehler' && opts.state !== 'laden' && route.request().method() === 'GET') {
      if (path === '/agents/a1')
        return json({
          ...libraryAgents[0],
          basePrompt: 'Du bist der Entwickler. Arbeite genau ein Ticket ab und halte dich an die Regeln.',
          permissions: { tools: ['Read', 'Edit', 'Bash'], commands: ['pnpm test'], maxTurns: 40, maxTokensPerTicket: 0 },
          slotReserve: 1,
          slotMax: 3,
        });
      if (path === '/agents/a1/column-prompts')
        return json([
          { columnId: 'c1', columnName: 'Offen', projectKey: 'HIVE', prompt: 'Lies zuerst die Akzeptanzkriterien.' },
          { columnId: 'c2', columnName: 'Review', projectKey: 'HIVE', prompt: '' },
        ]);
      if (path === '/agents/a1/versions')
        return json([
          { id: 'v2', agentId: 'a1', version: 2, basePrompt: 'Du bist der Entwickler. Arbeite genau ein Ticket ab und halte dich an die Regeln.', createdAt: '2026-12-02T10:00:00.000Z' },
          { id: 'v1', agentId: 'a1', version: 1, basePrompt: 'Du bist der Entwickler.', createdAt: '2026-12-01T10:00:00.000Z' },
        ]);
    }
    // The server itself is reachable in every scenario: without this the sidebar shows "Server nicht erreichbar"
    // with a second "Erneut versuchen" button, which collides with the error state of the page under test.
    if (path === '/health') return json({ status: 'ok', version: '0.1.0', uptimeSeconds: 60 });
    if (opts.state === 'fehler') return json({ message: 'Interner Fehler' }, 500);
    if (opts.state === 'laden') return new Promise<void>(() => undefined);
    if (path === '/github/accounts' && route.request().method() === 'GET')
      return json(
        opts.state === 'leer'
          ? []
          : [{ id: '11111111-1111-4111-8111-111111111111', label: 'Privat', login: 'sven', tokenTail: '1234', checkStatus: 'ok', checkedAt: '2026-01-01T00:00:00.000Z', tokenExpiresAt: opts.tokenExpiresAt ?? null }],
      );
    if (/^\/github\/accounts\/[^/]+\/repos$/.test(path))
      return json({
        items: [
          { fullName: 'sven/hivemind', defaultBranch: 'main' },
          { fullName: 'sven/website', defaultBranch: 'master' },
        ],
        page: 1,
        perPage: 50,
        total: 2,
        hasMore: false,
      });
    // HIVE-165: design page; liste = two drafts, leer = none
    if (opts.design && /^\/projects\/[^/]+\/design/.test(path)) {
      const sub = path.replace(/^\/projects\/[^/]+\/design/, '');
      if (sub === '/tokens') return json({ json: JSON.stringify({ color: { accent: '#6d5ef5', surface: '#ffffff' } }), css: ':root { --accent: #6d5ef5; }' });
      if (sub === '/draft')
        return json({ html: '<body style="margin:0;font:32px sans-serif;background:#eef"><h1>Entwurf</h1><p>Beispielinhalt</p></body>' });
      return json({
        stand: { source: 'github', ref: 'dev', commit: 'a1b2c3d4', fallbackReason: null },
        drafts:
          opts.design === 'leer'
            ? []
            : [
                { id: 'HIVE-165', name: 'design-seite-handy', path: 'design/drafts/HIVE-165.html', previewUrl: null, screenshots: [] },
                { id: 'P-02', name: 'board', path: 'design/P-02-board.html', previewUrl: null, screenshots: [] },
              ],
        syncedAt: '2026-01-01T00:00:00.000Z',
        fileCount: 2,
        syncError: null,
      });
    }
    // HIVE-129: machine with reported health
    if (opts.machines && path === '/machines')
      return json([
        {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Arbeitsrechner',
          online: true,
          appVersion: '1.0.0',
          lastSeenAt: '2026-01-01T00:00:00.000Z',
          revokedAt: null,
          claudeTokenEnabled: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          health: {
            measuredAt: new Date().toISOString(),
            worktrees: { count: 110, bytes: 42 * 1024 ** 3 },
            caches: { generations: 27, bytes: 18 * 1024 ** 3, newestComplete: true },
            trash: { folders: 18, bytes: 6 * 1024 ** 3 },
            disk: { drive: 'C:', freeBytes: 8 * 1024 ** 3, totalBytes: 500 * 1024 ** 3 },
            lastCleanup: {
              at: new Date().toISOString(),
              trigger: 'start',
              removed: { worktrees: 3, caches: 1, trash: 2 },
              skipped: [{ what: 'HIVE-5', reason: 'Lauf aktiv' }],
              errors: [],
            },
            checks: [
              { id: 'git', label: 'git', status: 'ok', text: '2.45' },
              { id: 'node', label: 'node', status: 'ok', text: '22.1' },
              { id: 'pnpm', label: 'pnpm', status: 'ok', text: '9.0' },
              { id: 'codegraph', label: 'codegraph', status: 'bad', text: 'fehlt' },
              { id: 'claude', label: 'Claude-Login', status: 'ok', text: 'angemeldet' },
            ],
          },
        },
      ]);
    if (path === '/projects/HIVE/github/suggestion') return json({ suggestion: null });
    if (path === '/projects/HIVE/pause-all' && route.request().method() === 'POST') return json({ paused: true, stopped: 2 });
    // HIVE-191: ticket with two image attachments for the viewer
    if (opts.bilder) {
      if (path.startsWith('/attachments/'))
        return route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
      if (path === '/tickets/HIVE-1' && route.request().method() === 'GET') {
        const att = (id: string, fileName: string) => ({
          id,
          ticketId: 't1',
          fileName,
          mimeType: 'image/png',
          sizeBytes: 100,
          createdAt: '2026-12-01T09:00:00.000Z',
        });
        return json({
          ticket: tickets[0],
          comments: [],
          attachments: [att('00000000-0000-0000-0000-000000000001', 'login-1.png'), att('00000000-0000-0000-0000-000000000002', 'login-2.png')],
          children: [],
          parentKey: null,
        });
      }
    }
    // HIVE-132: CI display; ci 'nicht-verbunden' = project without GitHub link
    if (opts.ci) {
      const linked = opts.ci !== 'nicht-verbunden';
      const at = '2026-12-01T09:50:00.000Z';
      const run = (name: string, conclusion: string | null, failedStep: string | null) => ({
        name,
        status: conclusion ? 'completed' : 'in_progress',
        conclusion,
        at,
        url: 'https://github.com/sven/hivemind/actions/runs/1',
        durationSec: conclusion ? 184 : null,
        failedStep,
      });
      if (path === '/projects/HIVE/ci')
        return json({
          linked,
          tickets: linked
            ? { 'HIVE-1': { state: 'failure', checkedAt: at }, 'HIVE-2': { state: 'running', checkedAt: at }, 'HIVE-3': { state: 'failure', checkedAt: at } }
            : {},
        });
      // HIVE-195: block "Code" (branch, GitHub links, changed files)
      if (/^\/tickets\/HIVE-\d+\/code$/.test(path)) {
        const repo = 'https://github.com/sven/hivemind';
        const file = (filename: string, status: string, additions: number, deletions: number, n: number) => ({
          filename,
          status,
          additions,
          deletions,
          url: `${repo}/compare/dev...HIVE-1-login#diff-${n.toString(16).padStart(8, '0')}`,
        });
        return json({
          linked,
          branch: 'HIVE-1-login',
          base: 'dev',
          links: linked ? { branch: `${repo}/tree/HIVE-1-login`, compare: `${repo}/compare/dev...HIVE-1-login`, commits: `${repo}/commits/HIVE-1-login` } : null,
          state: 'ok',
          error: null,
          ahead: linked ? 5 : null,
          lastCommitAt: linked ? new Date(Date.now() - 10 * 60_000).toISOString() : null,
          lastCommitMessage: linked ? 'HIVE-1: Login prüfen' : null,
          additions: linked ? 142 : 0,
          deletions: linked ? 18 : 0,
          files: linked
            ? [
                file('apps/web/src/components/Login.tsx', 'changed', 96, 12, 1),
                file('apps/web/src/components/Login.test.tsx', 'new', 40, 0, 2),
                file('apps/server/src/old-login.ts', 'deleted', 0, 6, 3),
              ]
            : [],
          truncated: false,
        });
      }
      if (/^\/tickets\/HIVE-\d+\/ci$/.test(path))
        return json({
          linked,
          branch: linked ? 'HIVE-1-login' : null,
          state: !linked ? 'none' : opts.ci === 'leer' ? 'none' : 'failure',
          checkedAt: at,
          runs: !linked || opts.ci === 'leer' ? [] : [run('CI', 'failure', 'Typecheck'), run('Update screenshots', 'success', null), run('CI', null, null)],
          error: null,
        });
    }
    // HIVE-128: Releases page; leer = no versions and no finished tickets, blockiert = CI red, laeuft = release in progress
    if (path === '/releases') {
      const empty = opts.state === 'leer';
      const markdown = empty
        ? 'Keine fertigen Tickets seit dem letzten Release.'
        : '## Neu\n- HIVE-120: Releases-Seite (5 Punkte)\n- HIVE-132: CI-Anzeige (3 Punkte)\n\n## Fehlerbehebungen\n- HIVE-144: Rückfragen-Liste (2 Punkte)';
      const step = (id: string, label: string, state: string) => ({ id, label, state });
      return json({
        lastTag: empty ? null : 'v0.1.0-dev.7',
        changelog: { features: [], fixes: [], count: empty ? 0 : 3 },
        markdown,
        versions: empty
          ? []
          : [
              {
                tag: 'v0.1.0-dev.7',
                date: '2026-11-28T10:00:00.000Z',
                prerelease: true,
                notes: '## Neu\n- HIVE-110: Update-Fenster (3 Punkte)',
                tickets: {
                  features: [{ key: 'HIVE-110', title: 'Update-Fenster', storyPoints: 3 }],
                  fixes: [{ key: 'HIVE-118', title: 'Board lädt Spalten doppelt', storyPoints: 1 }],
                  count: 2,
                  incomplete: false,
                },
              },
              {
                tag: 'v0.1.0-dev.6',
                date: '2026-11-20T10:00:00.000Z',
                prerelease: true,
                notes: '## Fehlerbehebungen\n- HIVE-101: Login-Fehler (1 Punkt)',
                tickets: { features: [], fixes: [], count: 0, incomplete: false },
              },
            ],
        ci: { state: opts.releases === 'blockiert' ? 'red' : 'green', reason: null },
        blocked: opts.releases === 'blockiert' ? { code: 'ci_red', reason: 'CI auf dev ist rot: Typecheck' } : null,
        running:
          opts.releases === 'laeuft'
            ? {
                failed: false,
                url: 'https://github.com/sven/hivemind/actions/runs/2',
                steps: [step('built', 'Gebaut', 'done'), step('published', 'Veröffentlicht', 'done'), step('server', 'Server aktualisiert', 'active'), step('app', 'App aktualisiert', 'pending')],
              }
            : null,
      });
    }
    const setup = /^\/agents\/([^/]+)(\/.*)?$/.exec(path);
    if (opts.einrichtung && setup) {
      const sub = setup[2] ?? '';
      if (sub === '/setup-chat')
        return json({
          busy: false,
          messages: [
            { id: 'm1', author: 'user', body: 'Der Prüfer soll knapper antworten.', createdAt: '2026-01-01T10:00:00.000Z', proposal: null },
            {
              id: 'm2',
              author: 'orchestrator',
              body: 'Ich kürze die Vorgabe und setze das Modell auf Sonnet.',
              createdAt: '2026-01-01T10:00:05.000Z',
              proposal: { id: 'pr1', version: 3, status: 'open', patch: { basePrompt: 'Prüfe Änderungen knapp und nenne nur Mängel.', modelRule: { model: 'sonnet' } } },
            },
          ],
        });
      if (sub === '/versions')
        return json([
          { id: 'v2', version: 2, prompt: 'Prüfe Änderungen ausführlich.', createdAt: '2026-01-01T09:00:00.000Z' },
          { id: 'v1', version: 1, prompt: 'Prüfe Änderungen.', createdAt: '2025-12-30T09:00:00.000Z' },
        ]);
      if (sub === '')
        return json({
          id: setup[1],
          name: 'Prüfer',
          builtinRole: null,
          basePrompt: 'Prüfe Änderungen ausführlich.',
          modelRule: { model: 'opus' },
          permissions: { tools: ['Read', 'Grep'], commands: ['git diff'], maxTurns: 30 },
          runLocation: 'local',
          slotReserve: 0,
          slotMax: null,
          projectCount: 1,
          createdAt: '2025-12-30T09:00:00.000Z',
          updatedAt: '2026-01-01T09:00:00.000Z',
        });
    }
    if (path === '/projects') return json([project]);
    if (opts.abnahme && path === '/projects/HIVE/board')
      return json({ project, columns: [...columns, testColumn], tickets: [tickets[0], tickets[1], abnahmeTicket] });
    if (opts.abnahme && opts.abnahmeFehler && path === '/tickets/HIVE-3') return json({ message: 'Interner Fehler' }, 500);
    if (opts.abnahme && path === '/tickets/HIVE-3' && route.request().method() === 'GET')
      return json({ ticket: abnahmeTicket, comments: [], attachments: [], children: [], parentKey: null });
    if (opts.backlog && path === '/projects/HIVE/board') {
      // HIVE-131: board with a backlog column (kind "backlog"), drafts in it
      const drafts = [
        { ...ticket(21, 'c0', 'Dark Mode prüfen'), storyPoints: 3, description: 'Text\n\n- [ ] Kriterium' },
        { ...ticket(22, 'c0', 'Export als CSV'), storyPoints: null, description: '', tags: ['idee'] },
        { ...ticket(23, 'c0', 'Onboarding überarbeiten'), storyPoints: 5 },
      ];
      return json({
        project,
        columns: [{ id: 'c0', projectId: 'p1', name: 'Backlog', position: -1, triggerRole: null, kind: 'backlog' }, ...columns],
        tickets: opts.state === 'leer' ? [] : [...drafts, ...tickets],
      });
    }
    if (path === '/projects/HIVE/chat')
      return json({
        busy: false,
        messages: [
          { id: 'c1', role: 'user', body: 'Was liegt gerade in „Bereit“?', createdAt: '2026-01-01T10:00:00.000Z' },
          { id: 'c2', role: 'orchestrator', body: 'In „Bereit“ liegen zwei Tickets: HIVE-1 und HIVE-2.', createdAt: '2026-01-01T10:00:05.000Z' },
        ],
      });
    if (path === '/projects/HIVE/board') return json({ project, columns, tickets: opts.state === 'leer' ? [] : opts.state === 'viel' ? manyTickets : tickets });
    if (path === '/projects/HIVE/settings')
      return json({
        ...project,
        projectDoc: '',
        agentConfig: { effective: resolveAgentConfig(undefined, undefined), sources: configSources(undefined, undefined), file: null },
      });
    if (path === '/projects/HIVE/docs/rebuild')
      return json({ status: 'idle', done: 0, total: 0, repo: { status: 'idle', done: 0, total: 0 } });
    if (path === '/projects/HIVE/model-settings') {
      const role = { model: 'sonnet', modelTiers: [] };
      return json({ consultant: role, developer: role, reviewer: role, designer: role });
    }
    if (path === '/projects/HIVE/agent-settings') {
      const r = (triggerColumn: string | null, runLocation = 'local') => ({ enabled: true, runLocation, triggerColumn, maxTurns: 40, maxTokensPerTicket: 0 });
      return json({
        columns: columns.map((c) => c.name),
        roles: { orchestrator: r(null, 'server'), consultant: r('Neu'), developer: r('Bereit'), reviewer: r('Review'), designer: r('Design') },
      });
    }
    // HIVE-124: HIVE-1 waits for a predecessor, HIVE-2 hangs
    const waits = {
      'HIVE-1': { type: 'dependency', text: 'wartet auf HIVE-12', detail: 'Der Vorgänger ist noch nicht in „Fertig“.', ticketKey: 'HIVE-12' },
      'HIVE-2': { type: 'stuck', text: 'hängt seit 23 Min, kein Lauf', detail: 'Kein Lauf, obwohl das Ticket in „In Arbeit“ liegt.', since: now },
    };
    if (path === '/usage')
      return json({
        days: 30,
        scope: 'project',
        totals: { input: 420000, output: 130000, cache: 900000, runs: 14 },
        perDay: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ day: `2026-12-0${d}`, input: 50000 + d * 9000, output: 15000 + d * 2000, cache: 100000 + d * 20000 })),
        tickets: [
          { key: 'HIVE-5', title: 'Verbrauchsseite', points: 8, tokens: 210000, runs: 5, returns: 2, done: true },
          { key: 'HIVE-2', title: 'Board gestalten', points: 5, tokens: 90000, runs: 3, returns: 0, done: true },
        ],
        scatter: [
          { key: 'HIVE-5', points: 8, tokens: 210000 },
          { key: 'HIVE-2', points: 5, tokens: 90000 },
        ],
        pointStats: [{ points: 5, count: 1, median: null }],
        roles: [{ role: 'developer', name: 'developer', tokens: 400000, runs: 8 }],
        models: [{ name: 'claude-sonnet', tokens: 550000, runs: 14 }],
        budget: { dailyTokens: 120000, weeklyTokens: 600000 },
      });
    if (path === '/projects/HIVE/wait-reasons') return json(opts.state === 'leer' ? {} : waits);
    if (path === '/inbox/stuck')
      return json(
        opts.state === 'leer' ? [] : [{ ticketKey: 'HIVE-2', projectKey: 'HIVE', title: 'Board gestalten', reason: waits['HIVE-2'] }],
      );
    const one = /^\/tickets\/(HIVE-\d+)\/wait-reason$/.exec(path);
    if (one) return json({ reason: opts.state === 'leer' ? null : ((waits as Record<string, unknown>)[one[1]!] ?? null) });
    if (path === '/inbox') {
      const at = '2026-01-01T00:00:00.000Z';
      return json({
        items:
          opts.state === 'leer'
            ? []
            : [
                { kind: 'question', ticketKey: 'HIVE-1', projectKey: 'HIVE', title: 'Login prüfen', createdAt: at, commentId: 'c1' },
                { kind: 'approval', ticketKey: 'HIVE-2', projectKey: 'HIVE', title: 'Board gestalten', createdAt: at, columnId: 'c2', columnName: 'Freigabe' },
                { kind: 'testing', ticketKey: 'HIVE-3', projectKey: 'HIVE', title: 'Tokens ergänzen', createdAt: at, columnId: 'c3', columnName: 'Bereit zum Testen', doneColumnId: 'c4' },
              ],
      });
    }
    if (path === '/settings') return json({ archiveAfterDays: 14 });
    // HIVE-179: Kommentar mit zwei Screenshots (Vorschaubilder) und ein reiner Textkommentar
    if (opts.screenshots) {
      const at = '2026-01-01T00:00:00.000Z';
      const a1 = '11111111-1111-1111-1111-111111111111';
      const a2 = '22222222-2222-2222-2222-222222222222';
      const att = (id: string) => ({ id, ticketId: '1', fileName: `${id.slice(0, 2)}.png`, mimeType: 'image/png', sizeBytes: 1000, createdAt: at, hasThumbnail: true });
      if (path.startsWith('/attachments/'))
        return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#888"/></svg>' });
      if (path === '/tickets/HIVE-1' && route.request().method() === 'GET')
        return json({
          ticket: tickets[0],
          comments: [
            { id: 's1', ticketId: '1', authorRole: 'developer', authorName: 'Developer', body: `Fertig attachment:HIVE-1/${a1} und attachment:HIVE-1/${a2}`, question: null, answers: null, createdAt: at },
            { id: 's0', ticketId: '1', authorRole: 'developer', authorName: 'Developer', body: 'Reiner Textkommentar.', question: null, answers: null, createdAt: at },
          ],
          attachments: [att(a1), att(a2)],
          children: [],
          parentKey: null,
        });
    }
    // HIVE-153: eigener Kommentar (sven) und Agenten-Kommentar; Löschen liefert den entfernten Kommentar oder 500
    if (opts.kommentare) {
      const at = '2026-01-01T00:00:00.000Z';
      const mine = { id: 'k1', ticketId: '1', authorRole: 'human', authorName: 'sven', body: 'Bitte auch den Handy-Fall prüfen.', question: null, answers: null, createdAt: at };
      const agent = { id: 'k0', ticketId: '1', authorRole: 'developer', authorName: 'Developer', body: 'Login-Maske umgesetzt.', question: null, answers: null, createdAt: at };
      const method = route.request().method();
      if (path === '/tickets/HIVE-1/comments/k1' && method === 'DELETE')
        return opts.kommentare === 'fehler'
          ? json({ message: 'Server nicht erreichbar' }, 500)
          : json({ ...mine, body: '', deletedAt: now, deletedBy: 'sven' });
      if (path === '/tickets/HIVE-1' && method === 'GET')
        return json({ ticket: tickets[0], comments: [agent, mine], attachments: [], children: [], parentKey: null });
    }
    if (opts.rueckfrage && path === '/tickets/HIVE-1' && route.request().method() === 'GET') {
      const at = '2026-01-01T00:00:00.000Z';
      const count = opts.rueckfrage === 'hoch' ? 12 : 1;
      const history = Array.from({ length: 40 }, (_, i) => ({
        id: `h${i}`,
        ticketId: '1',
        authorRole: 'developer',
        authorName: 'Developer',
        body: `Kommentar ${i + 1}: ${'Langer Verlaufstext. '.repeat(6)}`,
        question: null,
        answers: null,
        createdAt: at,
      }));
      return json({
        ticket: tickets[0],
        comments: [
          ...history,
          {
            id: 'q1',
            ticketId: '1',
            authorRole: 'consultant',
            authorName: 'Consultant',
            body: 'Frage',
            question: {
              title: 'Login prüfen',
              returnColumnId: 'c1',
              questions: Array.from({ length: count }, (_, i) => ({ id: `q${i}`, type: 'text', label: `Frage ${i + 1}?` })),
            },
            answers: null,
            createdAt: at,
          },
        ],
        attachments: [],
        children: [],
        parentKey: null,
      });
    }
    if (path === '/tickets/HIVE-1' && route.request().method() === 'GET' && route.request().headers()['referer']?.includes('/posteingang'))
      return json({
        ticket: tickets[0],
        comments: [
          {
            id: 'c1',
            ticketId: '1',
            authorRole: 'consultant',
            authorName: 'Consultant',
            body: 'Frage',
            question: { title: 'Login prüfen', returnColumnId: 'c1', questions: [{ id: 'a', type: 'text', label: 'Antwort?' }] },
            answers: null,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        attachments: [],
        children: [],
        parentKey: null,
      });
    // HIVE-187: epic list with progress (state leer = none)
    if (path === '/projects/HIVE/epics' && route.request().method() === 'GET')
      return json(
        opts.state === 'leer'
          ? []
          : [
              { id: 'e1', projectId: 'p1', name: 'Board-Überarbeitung', createdAt: now, progress: { doneTickets: 1, totalTickets: 3, donePoints: 3, totalPoints: 8 } },
              { id: 'e2', projectId: 'p1', name: 'Login und Sicherheit', createdAt: now, progress: { doneTickets: 0, totalTickets: 0, donePoints: 0, totalPoints: 0 } },
            ],
      );
    // HIVE-152: archive list, archive (HIVE-1 has a running agent) and restore
    if (path === '/projects/HIVE/tickets/search')
      return json(opts.archiv ? [{ ...ticket(7, 'c3', 'Alte Doku aufräumen'), archivedAt: now }, { ...ticket(8, 'c3', 'Login-Fehler beheben'), archivedAt: now }] : []);
    const arch = /^\/tickets\/(HIVE-\d+)\/(archive|restore)$/.exec(path);
    if (arch && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { stopRuns?: boolean } | null;
      if (arch[2] === 'archive' && arch[1] === 'HIVE-1' && !body?.stopRuns) return json({ message: 'Ein Agent arbeitet noch an diesem Ticket' }, 409);
      const n = Number(arch[1].slice(5));
      return json({ ...tickets[n - 1], archivedAt: arch[2] === 'archive' ? now : null });
    }
    if (/^\/tickets\/HIVE-\d\/(comments\/c1\/answers|move)$/.test(path)) return json({});
    if (path === '/tickets/HIVE-1') return json({ ticket: tickets[0], comments: [], attachments: [], children: [], parentKey: null, usage: { tokensUsed: 42000, tokenBudget: 100000, agentRole: 'developer', agentStatus: 'running', branch: 'hive-1-login-pruefen' } });
    // Every known ticket has a detail: the inbox loads the acceptance of HIVE-3 without the option "abnahme" (HIVE-125).
    const detail = /^\/tickets\/HIVE-(\d+)$/.exec(path);
    const known = detail && tickets[Number(detail[1]) - 1];
    if (known && route.request().method() === 'GET') return json({ ticket: known, comments: [], attachments: [], children: [], parentKey: null });
    // Docs-Seite: ohne Objekt-Antworten stürzt sie ab (`.trim()` auf undefined)
    if (path === '/projects/HIVE/docs') return json({ projectDoc: '# HIVE\n\nKurzbeschreibung.' });
    if (path === '/projects/HIVE/docs/decisions') return json({ state: 'ok', items: [] });
    if (path === '/projects/HIVE/docs/tickets') return json({ state: 'ok', items: [] });
    if (path === '/projects/HIVE/docs/toc') return json({ topics: [] });
    return json([]);
  });
  await page.addInitScript(() => {
    localStorage.setItem('theme', 'dark');
    // The push prompt (NotificationSettingsPage) opens as a modal whenever the browser reports permission
    // 'default'; some Chromium builds do, and the modal then blocks clicks (e.g. "Zustand" on /machines).
    localStorage.setItem('hivemind.push.asked', '1');
  });
}
