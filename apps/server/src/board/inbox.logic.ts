import { isDoneColumn, type InboxItem } from '@ab/shared';

interface ProjectRef {
  projectId: string;
  projectKey: string;
  projectName: string;
  ticketKey: string;
  ticketTitle: string;
  createdAt: Date;
}
export interface OpenQuestionRow extends ProjectRef {
  commentId: string;
  question: { permission?: unknown } | null;
  answers: unknown;
}
export type ReviewRow = ProjectRef;
export interface ColumnRef {
  id: string;
  projectId: string;
  name: string;
}

/** HIVE-116: open questions, permissions and review tickets as one list, newest first. */
export function buildInbox(questions: OpenQuestionRow[], reviews: ReviewRow[], columns: ColumnRef[]): InboxItem[] {
  const doneByProject = new Map<string, string>();
  for (const c of columns) if (isDoneColumn(c.name) && !doneByProject.has(c.projectId)) doneByProject.set(c.projectId, c.id);
  const base = (r: ProjectRef) => ({
    projectId: r.projectId,
    projectKey: r.projectKey,
    projectName: r.projectName,
    ticketKey: r.ticketKey,
    ticketTitle: r.ticketTitle,
    createdAt: r.createdAt.toISOString(),
  });
  const items: InboxItem[] = [
    ...questions
      .filter((q) => q.question && !q.answers)
      .map((q): InboxItem => ({
        ...base(q),
        kind: q.question?.permission ? 'permission' : 'question',
        commentId: q.commentId,
        doneColumnId: null,
      })),
    ...reviews.map((r): InboxItem => ({
      ...base(r),
      kind: 'review',
      commentId: null,
      doneColumnId: doneByProject.get(r.projectId) ?? null,
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
