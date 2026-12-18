import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ARCHIVE_RUN_ACTIVE_MESSAGE } from '@ab/shared';
import type {
  AgentColumn,
  ProjectAgent,
  AgentSettings,
  UpdateAgentSettings,
  Attachment,
  Board,
  Column,
  Comment,
  CreateProjectInput,
  CreateTicketInput,
  EpicWithProgress,
  GlobalSettings,
  Notification,
  Project,
  ModelSettings,
  ProjectSettings,
  ReportBugInput,
  ReportBugResult,
  SetAcceptanceInput,
  Ticket,
  TicketDetail,
  UpdateProjectInput,
  UpdateTicketInput,
} from '@ab/shared';
import { api, ApiError } from './client';
import { inboxKey } from './inbox';
import { appendPage, applyMove, prependComments, upsertTicket } from '../board/logic';
import { markLocalMove } from '../board/localMoves';
import { toast } from '../ui/toast';

export const keys = {
  projects: ['projects'] as const,
  board: (projectKey: string) => ['board', projectKey] as const,
  ticket: (ticketKey: string) => ['ticket', ticketKey] as const,
  notifications: ['notifications'] as const,
  settings: (projectKey: string) => ['project-settings', projectKey] as const,
  globalSettings: ['global-settings'] as const,
  archive: (projectKey: string, q: string, scope: string) => ['archive', projectKey, q, scope] as const,
};

const tagQuery = (tags: string[]) => (tags.length ? `?${tags.map((t) => `tag=${encodeURIComponent(t)}`).join('&')}` : '');

export const boardApi = {
  projects: () => api<Project[]>('/projects'),
  createProject: (input: CreateProjectInput) => api<Project>('/projects', { method: 'POST', body: input }),
  board: (projectKey: string, tags: string[] = []) =>
    api<Board>(`/projects/${projectKey}/board${tagQuery(tags)}`),
  projectTags: (projectKey: string) => api<string[]>(`/projects/${projectKey}/tags`),
  epics: (projectKey: string) => api<EpicWithProgress[]>(`/projects/${projectKey}/epics`),
  ticket: (ticketKey: string) => api<TicketDetail>(`/tickets/${ticketKey}`),
  createTicket: (projectKey: string, input: CreateTicketInput) =>
    api<Ticket>(`/projects/${projectKey}/tickets`, { method: 'POST', body: input }),
  updateTicket: (ticketKey: string, input: UpdateTicketInput) =>
    api<Ticket>(`/tickets/${ticketKey}`, { method: 'PATCH', body: input }),
  moveTicket: (ticketKey: string, columnId: string, position: number, confirmOpenBugs?: boolean) =>
    api<Ticket>(`/tickets/${ticketKey}/move`, {
      method: 'POST',
      body: confirmOpenBugs ? { columnId, position, confirmOpenBugs } : { columnId, position },
    }),
  /** HIVE-125 */
  setAcceptance: (ticketKey: string, input: SetAcceptanceInput) =>
    api<Ticket>(`/tickets/${ticketKey}/acceptance`, { method: 'PUT', body: input }),
  reportBug: (ticketKey: string, input: ReportBugInput) =>
    api<ReportBugResult>(`/tickets/${ticketKey}/report-bug`, { method: 'POST', body: input }),
  addComment: (ticketKey: string, body: string) =>
    api<Comment>(`/tickets/${ticketKey}/comments`, { method: 'POST', body: { body } }),
  /** HIVE-153 */
  deleteComment: (ticketKey: string, id: string) => api<Comment>(`/tickets/${ticketKey}/comments/${id}`, { method: 'DELETE' }),
  restoreComment: (ticketKey: string, id: string) =>
    api<Comment>(`/tickets/${ticketKey}/comments/${id}/restore`, { method: 'POST' }),
  commentsBefore: (ticketKey: string, beforeId: string) =>
    api<Comment[]>(`/tickets/${ticketKey}/comments?before=${beforeId}`),
  createColumn: (projectKey: string, name: string) =>
    api<Column>(`/projects/${projectKey}/columns`, { method: 'POST', body: { name } }),
  updateColumn: (id: string, input: { name?: string; position?: number; queuePriority?: number; agentLimit?: number | null }) =>
    api<Column[]>(`/columns/${id}`, { method: 'PATCH', body: input }),
  deleteColumn: (id: string) => api<void>(`/columns/${id}`, { method: 'DELETE' }),
  unsplitTicket: (ticketKey: string) => api<TicketDetail>(`/tickets/${ticketKey}/unsplit`, { method: 'POST' }),
  deleteTicket: (ticketKey: string) => api<void>(`/tickets/${ticketKey}`, { method: 'DELETE' }),
  columnTickets: (id: string, offset: number) => api<Ticket[]>(`/columns/${id}/tickets?offset=${offset}`),
  notifications: () => api<Notification[]>('/notifications'),
  markRead: (ids: string[] | 'all') => api<void>('/notifications/read', { method: 'POST', body: { ids } }),
  settings: (projectKey: string) => api<ProjectSettings>(`/projects/${projectKey}/settings`),
  searchTickets: (projectKey: string, q: string, scope: 'all' | 'active' | 'archived') =>
    api<Ticket[]>(`/projects/${projectKey}/tickets/search?scope=${scope}&q=${encodeURIComponent(q)}`),
  restoreTicket: (ticketKey: string, position?: number) =>
    api<Ticket>(`/tickets/${ticketKey}/restore`, { method: 'POST', body: position === undefined ? {} : { position } }),
  archiveTicket: (ticketKey: string, stopRuns = false) =>
    api<Ticket>(`/tickets/${ticketKey}/archive`, { method: 'POST', body: stopRuns ? { stopRuns } : {} }),
  globalSettings: () => api<GlobalSettings>('/settings'),
  updateGlobalSettings: (input: GlobalSettings) => api<GlobalSettings>('/settings', { method: 'PATCH', body: input }),
  agentSettings: (projectKey: string) => api<AgentSettings>(`/projects/${projectKey}/agent-settings`),
  projectAgents: (projectKey: string) => api<ProjectAgent[]>(`/projects/${projectKey}/agents`),
  setAgentColumns: (projectKey: string, agentId: string, columns: AgentColumn[]) =>
    api<ProjectAgent>(`/projects/${projectKey}/agents/${agentId}/columns`, { method: 'PUT', body: { columns } }),
  updateAgentSettings: (projectKey: string, input: UpdateAgentSettings) =>
    api<AgentSettings>(`/projects/${projectKey}/agent-settings`, { method: 'PATCH', body: input }),
  modelSettings: (projectKey: string) => api<ModelSettings>(`/projects/${projectKey}/model-settings`),
  updateModelSettings: (projectKey: string, input: ModelSettings) =>
    api<ModelSettings>(`/projects/${projectKey}/model-settings`, { method: 'PATCH', body: input }),
  updateProject: (projectKey: string, input: UpdateProjectInput) =>
    api<Project>(`/projects/${projectKey}`, { method: 'PATCH', body: input }),
  /** HIVE-77: override the current agent count until the end of today; null lifts it */
  setAgentOverride: (projectKey: string, count: number | null) =>
    api<Project>(`/projects/${projectKey}/agent-override`, { method: 'PUT', body: { count } }),
  async upload(ticketKey: string, file: File): Promise<Attachment> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/tickets/${ticketKey}/attachments`, {
      method: 'POST',
      body: form,
      credentials: 'same-origin',
    });
    const data = (await res.json()) as Attachment & { message?: string };
    if (!res.ok) throw new ApiError(res.status, data.message ?? `Fehler ${res.status}`);
    return data;
  },
};

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: boardApi.projects });
export const useBoard = (projectKey: string) =>
  useQuery({ queryKey: keys.board(projectKey), queryFn: () => boardApi.board(projectKey) });
/** HIVE-22: server-side tag filter (all matches, no page cap); merged into the live board by the page. */
export const useFilteredBoard = (projectKey: string, tags: string[]) =>
  useQuery({
    queryKey: ['board-filtered', projectKey, tags] as const,
    queryFn: () => boardApi.board(projectKey, tags),
    enabled: tags.length > 0,
  });
/** HIVE-22: custom tags used in the project (suggestions) */
export const useProjectTags = (projectKey: string) =>
  useQuery({ queryKey: ['project-tags', projectKey] as const, queryFn: () => boardApi.projectTags(projectKey) });
/** HIVE-186: epics of the project with progress (done of total tickets) */
export const useProjectEpics = (projectKey: string) =>
  useQuery({ queryKey: ['project-epics', projectKey] as const, queryFn: () => boardApi.epics(projectKey) });
export const useTicket =(ticketKey: string | undefined) =>
  useQuery({
    queryKey: keys.ticket(ticketKey ?? ''),
    queryFn: () => boardApi.ticket(ticketKey!),
    enabled: !!ticketKey,
  });

/** Removes the ticket from the cached board right away; the live event confirms it for other tabs. */
export function useDeleteTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ticket: Ticket) => boardApi.deleteTicket(ticket.key),
    onSuccess: (_r, ticket) => {
      qc.setQueryData<Board>(keys.board(projectKey), (b) =>
        b ? { ...b, tickets: b.tickets.filter((t) => t.id !== ticket.id) } : b,
      );
      qc.removeQueries({ queryKey: keys.ticket(ticket.key) });
      toast.success(`${ticket.key} gelöscht`);
    },
    onError: (err) => toast.error('Ticket nicht gelöscht', err instanceof Error ? err.message : undefined),
  });
}

/** M3b: next page of a long column, merged into the cached board. */
export function useLoadMore(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, offset }: { columnId: string; offset: number }) =>
      boardApi.columnTickets(columnId, offset),
    onSuccess: (page, { columnId }) =>
      qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? appendPage(b, columnId, page) : b)),
    onError: (err) => toast.error('Weitere Tickets nicht geladen', err instanceof Error ? err.message : undefined),
  });
}

/** F-41: the card moves immediately; on failure the board snaps back and a toast explains why. */
export const UNDO_CONFLICT = 'Das Ticket wurde inzwischen verschoben, zum Beispiel von einem Agenten. Es bleibt, wo es jetzt ist.';

/**
 * HIVE-126: moves the ticket back to its old column and position, but only if it still sits where the user put it.
 * Otherwise nothing is overwritten and the user gets a clear message. Returns whether it was restored.
 */
export async function undoMove(
  qc: QueryClient,
  projectKey: string,
  from: { key: string; id: string; columnId: string; position: number },
  movedTo: string,
): Promise<boolean> {
  try {
    const current = (await boardApi.ticket(from.key)).ticket;
    if (current.columnId !== movedTo) {
      toast.error('Nicht rückgängig gemacht', UNDO_CONFLICT);
      return false;
    }
    markLocalMove(from.id);
    const t = await boardApi.moveTicket(from.key, from.columnId, from.position);
    qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b));
    return true;
  } catch (err) {
    toast.error('Nicht rückgängig gemacht', err instanceof Error ? err.message : undefined);
    return false;
  }
}

export function useMoveTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ticket: Ticket; columnId: string; position: number }) =>
      boardApi.moveTicket(v.ticket.key, v.columnId, v.position),
    onSuccess: (_t, v) => {
      if (v.ticket.columnId === v.columnId && v.ticket.position === v.position) return;
      toast.undo(`${v.ticket.key} verschoben`, () => void undoMove(qc, projectKey, v.ticket, v.columnId));
    },
    onMutate: (v) => {
      // HIVE-147: update the cache synchronously, so the drop animation of the overlay ends at the new slot
      // (an await before this made the overlay fly back to the old column first).
      const previous = qc.getQueryData<Board>(keys.board(projectKey));
      markLocalMove(v.ticket.id);
      if (previous) qc.setQueryData(keys.board(projectKey), applyMove(previous, v.ticket.id, v.columnId, v.position));
      void qc.cancelQueries({ queryKey: keys.board(projectKey) });
      return { previous };
    },
    onError: (err, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.board(projectKey), ctx.previous);
      toast.error('Verschieben fehlgeschlagen', (err as Error).message);
    },
  });
}

export function useCreateTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTicketInput) => boardApi.createTicket(projectKey, input),
    onSuccess: (t) => qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b)),
    onError: (err) => toast.error('Ticket konnte nicht angelegt werden', (err as Error).message),
  });
}

/** Field edits show at once; the server answer replaces the optimistic copy, a failure restores the old one. */
export function useUpdateTicket(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateTicketInput) => boardApi.updateTicket(ticketKey, input),
    onMutate: (input) => {
      const previous = qc.getQueryData<TicketDetail>(keys.ticket(ticketKey));
      if (previous)
        qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), {
          ...previous,
          ticket: { ...previous.ticket, ...input },
        });
      return { previous };
    },
    onSuccess: (t, input) => {
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) => (d ? { ...d, ticket: t } : d));
      if (input.tags) void qc.invalidateQueries({ queryKey: ['project-tags'] });
    },
    onError: (err, _input, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.ticket(ticketKey), ctx.previous);
      toast.error('Speichern fehlgeschlagen', (err as Error).message);
    },
  });
}

/** HIVE-39: dissolve the split; sub-tickets stay on the board without their link. */
export function useUnsplitTicket(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => boardApi.unsplitTicket(ticketKey),
    onSuccess: (d) => qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), d),
    onError: (err) => toast.error('Aufteilung konnte nicht gelöst werden', (err as Error).message),
  });
}

/** HIVE-159: "Fortsetzen" lifts the loop brake of a ticket. */
export function useResumeTicket(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<Ticket>(`/tickets/${ticketKey}/resume`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.ticket(ticketKey) });
      void qc.invalidateQueries({ queryKey: inboxKey });
    },
    onError: (err) => toast.error('Fortsetzen nicht möglich', (err as Error).message),
  });
}

export function useAddComment(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => boardApi.addComment(ticketKey, body),
    onSuccess: (c) =>
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) =>
        d && !d.comments.some((x) => x.id === c.id) ? { ...d, comments: [...d.comments, c] } : d,
      ),
    onError: (err) => toast.error('Kommentar nicht gespeichert', (err as Error).message),
  });
}

const replaceComment = (qc: QueryClient, ticketKey: string, c: Comment) =>
  qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) =>
    d ? { ...d, comments: d.comments.map((x) => (x.id === c.id ? c : x)) } : d,
  );

/** HIVE-153: soft delete with undo toast (8 s); a failure keeps the comment and offers a retry. */
export function useDeleteComment(ticketKey: string) {
  const qc = useQueryClient();
  const run = (id: string): void => {
    boardApi.deleteComment(ticketKey, id).then(
      (c) => {
        replaceComment(qc, ticketKey, c);
        toast.undo('Kommentar entfernt', () => {
          boardApi.restoreComment(ticketKey, id).then(
            (r) => replaceComment(qc, ticketKey, r),
            (err: Error) => toast.error('Wiederherstellen fehlgeschlagen', err.message),
          );
        });
      },
      (err: Error) => toast.error('Kommentar nicht gelöscht', err.message, () => run(id)),
    );
  };
  return run;
}

/** M3b: older comments prepended to the cached ticket; "has more" = loaded < commentCount. */
export function useLoadOlderComments(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (beforeId: string) => boardApi.commentsBefore(ticketKey, beforeId),
    onSuccess: (page) =>
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) => (d ? prependComments(d, page) : d)),
    onError: (err) => toast.error('Ältere Kommentare nicht geladen', err instanceof Error ? err.message : undefined),
  });
}

/** HIVE-31: add/remove a predecessor; the server answer patches the panel, live events patch the cards. */
export function useDependencies(ticketKey: string) {
  const qc = useQueryClient();
  const patch = (t: Ticket) =>
    qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) => (d ? { ...d, ticket: t } : d));
  const add = useMutation({
    mutationFn: (blockedBy: string) =>
      api<Ticket>(`/tickets/${ticketKey}/dependencies`, { method: 'POST', body: { blockedBy } }),
    onSuccess: patch,
    onError: (err) => toast.error('Vorgänger nicht gesetzt', err instanceof Error ? err.message : undefined),
  });
  const remove = useMutation({
    mutationFn: (blockedBy: string) =>
      api<Ticket>(`/tickets/${ticketKey}/dependencies/${blockedBy}`, { method: 'DELETE' }),
    onSuccess: patch,
    onError: (err) => toast.error('Vorgänger nicht entfernt', err instanceof Error ? err.message : undefined),
  });
  return { add, remove };
}

export const useNotifications = () => useQuery({ queryKey: keys.notifications, queryFn: boardApi.notifications });
export const useProjectSettings = (projectKey: string) =>
  useQuery({ queryKey: keys.settings(projectKey), queryFn: () => boardApi.settings(projectKey) });

export const useProjectAgents = (projectKey: string) =>
  useQuery({ queryKey: ['project-agents', projectKey] as const, queryFn: () => boardApi.projectAgents(projectKey) });
export const useAgentSettings =(projectKey: string) =>
  useQuery({ queryKey: ['agent-settings', projectKey] as const, queryFn: () => boardApi.agentSettings(projectKey) });

export const useModelSettings =(projectKey: string) =>
  useQuery({ queryKey: ['model-settings', projectKey] as const, queryFn: () => boardApi.modelSettings(projectKey) });

export const useGlobalSettings = () => useQuery({ queryKey: keys.globalSettings, queryFn: boardApi.globalSettings });
/** HIVE-3: archived tickets of a project, or a search over all tickets (`scope` all). */
export const useTicketSearch = (projectKey: string, q: string, scope: 'all' | 'active' | 'archived') =>
  useQuery({
    queryKey: keys.archive(projectKey, q, scope),
    queryFn: () => boardApi.searchTickets(projectKey, q, scope),
  });

export const UNDO_ARCHIVE_CONFLICT =
  'Das Ticket wurde inzwischen wiederhergestellt oder verändert. Es bleibt, wie es jetzt ist.';

/**
 * HIVE-152: puts an archived ticket back to its old column and position. A 409 means somebody restored or
 * changed it in the meantime; then nothing is overwritten and the user gets a clear message.
 */
export async function undoArchive(qc: QueryClient, projectKey: string, ticket: Ticket): Promise<boolean> {
  try {
    const t = await boardApi.restoreTicket(ticket.key, ticket.position);
    qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b));
    void qc.invalidateQueries({ queryKey: ['archive'] });
    return true;
  } catch (err) {
    toast.error('Nicht rückgängig gemacht', err instanceof ApiError && err.status === 409 ? UNDO_ARCHIVE_CONFLICT : undefined);
    return false;
  }
}

/** HIVE-152: archives a ticket and offers "Rückgängig". Failures reach `onError` (e.g. to ask about a running agent). */
export function useArchiveTicket(projectKey: string, onRunActive?: (ticket: Ticket) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ticket: Ticket; stopRuns?: boolean }) => boardApi.archiveTicket(v.ticket.key, v.stopRuns),
    onSuccess: (t, v) => {
      qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b));
      void qc.invalidateQueries({ queryKey: ['archive'] });
      void qc.invalidateQueries({ queryKey: keys.ticket(v.ticket.key) });
      toast.undo(`${v.ticket.key} archiviert`, () => void undoArchive(qc, projectKey, v.ticket));
    },
    onError: (err, v) => {
      if (err instanceof ApiError && err.status === 409 && err.message === ARCHIVE_RUN_ACTIVE_MESSAGE && onRunActive) onRunActive(v.ticket);
      else toast.error('Ticket nicht archiviert', err instanceof Error ? err.message : undefined);
    },
  });
}

export function useRestoreTicket(projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ticket: Ticket) => boardApi.restoreTicket(ticket.key),
    onSuccess: (t) => {
      qc.setQueryData<Board>(keys.board(projectKey), (b) => (b ? upsertTicket(b, t) : b));
      void qc.invalidateQueries({ queryKey: ['archive'] });
      toast.success(`${t.key} wiederhergestellt`);
    },
    onError: (err) => toast.error('Wiederherstellen fehlgeschlagen', err instanceof Error ? err.message : undefined),
  });
}

export function useUpload(ticketKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => boardApi.upload(ticketKey, file),
    onSuccess: (a) =>
      qc.setQueryData<TicketDetail>(keys.ticket(ticketKey), (d) =>
        d && !d.attachments.some((x) => x.id === a.id) ? { ...d, attachments: [...d.attachments, a] } : d,
      ),
    onError: (err) => toast.error('Hochladen fehlgeschlagen', (err as Error).message),
  });
}
