import { isDoneColumn, type InboxItem } from '@ab/shared';

interface ProjectRef {
  projectId: string;
  projectKey: string;
  ticketKey: string;
  ticketTitle: string;
  createdAt: Date;
}
export interface OpenQuestionRow extends ProjectRef {
  commentId: string;
  question: { permission?: unknown } | null;
  answers: unknown;
}
export interface ReviewRow extends ProjectRef {
  columnId: string;
  columnName: string;
}
export interface ColumnRef {
  id: string;
  projectId: string;
  name: string;
}

/** HIVE-116: open questions, permissions and testing tickets as one list, newest first. */
export interface LoopRow extends ProjectRef {
  reason: string;
}

export function buildInbox(
  questions: OpenQuestionRow[],
  reviews: ReviewRow[],
  columns: ColumnRef[],
  held: LoopRow[] = [],
): InboxItem[] {
  const doneByProject = new Map<string, string>();
  for (const c of columns) if (isDoneColumn(c.name) && !doneByProject.has(c.projectId)) doneByProject.set(c.projectId, c.id);
  const base = (r: ProjectRef) => ({
    projectKey: r.projectKey,
    ticketKey: r.ticketKey,
    title: r.ticketTitle,
    createdAt: r.createdAt.toISOString(),
  });
  const items: InboxItem[] = [
    ...held.map((h): InboxItem => ({ ...base(h), kind: 'loop', reason: h.reason })),
    ...questions
      .filter((q) => q.question && !q.answers)
      .map((q): InboxItem => ({
        ...base(q),
        kind: q.question?.permission ? 'permission' : 'question',
        commentId: q.commentId,
      })),
    ...reviews.map((r): InboxItem => ({
      ...base(r),
      kind: 'testing',
      columnId: r.columnId,
      columnName: r.columnName,
      doneColumnId: doneByProject.get(r.projectId) ?? null,
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
