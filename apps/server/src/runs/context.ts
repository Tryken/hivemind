import type { Comment, RunnableRole } from '@ab/shared';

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
- Commit with message "<TICKET>: <summary>". Never push, never touch other branches.
- Screenshots, logs or files for the user: attach_file. Never paste large outputs into comments.
- Blocked by a product decision: ask_user once and stop immediately.
- When done: comment in German (what changed, how to test, open points), then move_status to "Bereit zum Testen".`,
};

export function systemPrompt(role: RunnableRole, extra: string): string {
  const base = ROLE_PROMPTS[role];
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
}): string {
  const recent = input.comments.slice(-12);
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
  ].join('\n\n');
}
