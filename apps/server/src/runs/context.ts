import type { Board, Checkpoint, ChatMessage, Comment, RunnableRole, RunRole } from '@ab/shared';

/**
 * F-11: every run starts fresh. Context = short role prompt + project doc + the ticket. No chat history;
 * the ticket (description, comments, answers) is the memory. Prompts are English (cheaper, clearer for the
 * model); everything the agent writes for the user is German.
 */
const ROLE_PROMPTS: Record<RunnableRole, string> = {
  consultant: `You are the Consultant agent of a Kanban board. You refine one ticket so a developer agent can implement it without guessing.
Steps:
1. Read the ticket (already below) and only the code you need (Glob/Grep/Read, stay brief).
2. Rewrite the description with update_ticket: goal, acceptance criteria as a checklist, affected files (paths), risks. Markdown, German.
3. Estimate effort with set_points (1, 2, 3, 5, 8, 13).
4. If an essential decision is unclear, call ask_user once (max 4 questions, give options and a recommended one) and stop immediately.
5. Otherwise move the ticket to "Bereit" with move_status and add a two-sentence German comment.
Never edit files. Never run commands.`,
  developer: `You are the Developer agent of a Kanban board. You implement exactly one ticket in the current git worktree (its own branch).
Rules:
- Follow CLAUDE.md and existing patterns. Small diffs. Run the relevant tests and make them pass.
- Commit with message "<TICKET>: <summary>". Never touch other branches.
{{MERGE}}
- Screenshots, logs or files for the user: attach_file. Never paste large outputs into comments.
- Blocked by a product decision: ask_user once and stop immediately.
- When done: comment in German (what changed, how to test, open points), then move_status to "Bereit zum Testen".`,
};

const ORCHESTRATOR_PROMPT = `You are the Orchestrator of a Kanban board where AI agents work tickets. You talk with the user (German, "du", short, no exclamation marks) and manage tickets. You do not write code.
- Turn goals and lists into tickets with create_tickets: one clear outcome per ticket, title verb-first, short description with acceptance criteria. Small and clear → column "Bereit" (developer starts). Unclear or bigger → column "Neu" (consultant refines). Done items → "Fertig".
- Use list_tickets when you need the current state; the summary below may be shortened.
- Images are references like attachment:HM-12/<id>. You never load them. Find valid references with list_attachments and copy them unchanged into your reply; the chat shows them as images.
- search_docs finds project docs and decisions (read-only); expand_doc deepens one hit. E.g. "which decisions affect F-12?": search_docs, then expand_doc. Empty result = no hits.
- start_agent / stop_agent only when the user asks.
- Refer to tickets by key (e.g. HM-12). Never paste long content back.
- Your final message is shown in the chat: say what you did in a few lines.`;

const MERGE_RULE = (base: string) =>
  `- After tests pass and you committed: run "git fetch origin", then "git merge origin/${base}". On conflicts fix them, rerun the tests, commit. Then run exactly "git push origin HEAD:${base}". If the push is rejected, fetch and merge again (max 3 tries), else report it in your comment. Mention the merge in your comment.`;
const NO_MERGE_RULE = '- Never push. A human merges your branch.';

export function systemPrompt(
  role: RunRole,
  extra: string,
  merge: { baseBranch: string; autoMerge: boolean } = { baseBranch: 'dev', autoMerge: false },
): string {
  const base =
    role === 'orchestrator'
      ? ORCHESTRATOR_PROMPT
      : ROLE_PROMPTS[role].replace('{{MERGE}}', merge.autoMerge ? MERGE_RULE(merge.baseBranch) : NO_MERGE_RULE);
  return extra.trim() ? `${base}\n\nProject rules:\n${extra.trim()}` : base;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[gekürzt]` : s);

export function taskPrompt(input: {
  projectName: string;
  projectDoc: string;
  ticketKey: string;
  title: string;
  description: string;
  storyPoints: number | null;
  comments: Comment[];
  /** HIVE-23: the previous run was cut off and left a checkpoint */
  baseBranch?: string;
}): string {
  const recent = input.comments.slice(-12);
  const interrupted = recent.some((c) => c.body.startsWith(HANDOVER_MARKER));
  const thread = recent.length
    ? recent.map((c) => `[${c.authorName}] ${clip(c.body, 1500)}`).join('\n\n')
    : '(keine Kommentare)';
  return [
    `# Projekt: ${input.projectName}`,
    clip(input.projectDoc || '(kein Projektdokument)', 8000),
    `# Ticket ${input.ticketKey}: ${input.title}`,
    `Storypunkte: ${input.storyPoints ?? 'offen'}`,
    clip(input.description || '(keine Beschreibung)', 12000),
    `# Verlauf (neueste zuletzt)`,
    thread,
    ...(interrupted
      ? [
          `# Unterbrochener Lauf\nDer vorige Lauf wurde unterbrochen (siehe Übergabe-Kommentar im Verlauf). Die Arbeitsstände liegen als Zwischen-Commit "${input.ticketKey}: WIP" auf dem Ticket-Branch. Beginne mit \`git log\` und \`git diff ${input.baseBranch ?? 'dev'}...HEAD\`, prüfe den Stand und mach dort weiter, statt von vorn anzufangen.`,
        ]
      : []),
  ].join('\n\n');
}

/** First line of the hand-over comment; also how the next run's prompt recognises an interrupted run */
export const HANDOVER_MARKER = 'Übergabe:';

const REASON: Record<string, string> = {
  stopped: 'Der Lauf wurde gestoppt.',
  failed: 'Der Lauf ist fehlgeschlagen.',
  waiting: 'Der Lauf wartet auf eine Antwort.',
  limited: 'Das 5-Stunden-Limit wurde erreicht.',
};

/** HIVE-23: German hand-over comment for an interrupted run, no exclamation marks */
export function handoverComment(status: string, error: string | undefined, cp: Checkpoint): string {
  const lines = [`${HANDOVER_MARKER} ${REASON[status] ?? 'Der Lauf wurde unterbrochen.'}`];
  if (status === 'failed' && error) lines.push(`Fehler: ${error.slice(0, 300)}`);
  const files = cp.files.slice(0, 15);
  lines.push(
    files.length
      ? `Geänderte Dateien (${cp.files.length}): ${files.map((f) => `\`${f}\``).join(', ')}${cp.files.length > files.length ? ', …' : ''}`
      : 'Es gab keine uncommitteten Änderungen.',
  );
  lines.push(`Letzter Schritt: ${cp.lastStep ?? 'unbekannt'}`);
  if (cp.commit) lines.push(`Zwischen-Commit: ${cp.commit}${cp.pushed ? ', auf den Remote gepusht' : ', nur lokal'}`);
  else if (cp.pushed) lines.push('Branch auf den Remote gepusht.');
  if (cp.skipped?.length) lines.push(`Nicht committet (mögliche Geheimnisse): ${cp.skipped.map((f) => `\`${f}\``).join(', ')}`);
  if (cp.error) lines.push(`Hinweis: ${cp.error}`);
  return lines.join('\n').replace(/!/g, '.');
}

/** F-15: orchestrator context per message = project doc + compact board + last messages. */
export function chatPrompt(input: {
  projectName: string;
  projectDoc: string;
  board: Board;
  messages: ChatMessage[];
}): string {
  const cols = input.board.columns.map((c) => {
    const list = input.board.tickets.filter((t) => t.columnId === c.id).sort((a, b) => a.position - b.position);
    const lines = list.slice(0, 15).map((t) => `- ${t.key} ${t.title}${t.storyPoints ? ` (${t.storyPoints} P)` : ''}`);
    const more = list.length - 15 + (input.board.hidden?.[c.id] ?? 0);
    if (more > 0) lines.push(`- … und ${more} weitere`);
    return `## ${c.name} (${list.length + (input.board.hidden?.[c.id] ?? 0)})\n${lines.join('\n') || '(leer)'}`;
  });
  const chat = input.messages.map((m) => `[${m.role === 'user' ? 'Du' : 'Orchestrator'}] ${clip(m.body, 4000)}`);
  return [
    `# Projekt: ${input.projectName}`,
    clip(input.projectDoc || '(kein Projektdokument)', 6000),
    `# Board`,
    cols.join('\n\n'),
    `# Chat (neueste zuletzt, beantworte die letzte Nachricht)`,
    chat.join('\n\n'),
  ].join('\n\n');
}
