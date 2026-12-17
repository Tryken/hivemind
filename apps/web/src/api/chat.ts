import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ATTACHMENT_REF_RE,
  parseAttachmentRef,
  type AttachmentRef,
  type BoardEvent,
  type ChatMessage,
  type ChatState,
} from '@ab/shared';
import { api } from './client';
import { toast } from '../ui/toast';

export const chatKey = (projectId: string, projectKey: string) => ['chat', projectId, projectKey] as const;

export const chatApi = {
  state: (projectKey: string) => api<ChatState>(`/projects/${projectKey}/chat`),
  send: (projectKey: string, body: string) =>
    api<ChatMessage>(`/projects/${projectKey}/chat`, { method: 'POST', body: { body } }),
};

export const useChat = (projectId: string, projectKey: string) =>
  useQuery({
    queryKey: chatKey(projectId, projectKey),
    queryFn: () => chatApi.state(projectKey),
    enabled: !!projectId,
  });

export function appendMessage(state: ChatState, msg: ChatMessage): ChatState {
  if (state.messages.some((m) => m.id === msg.id)) return state;
  return { ...state, messages: [...state.messages, msg] };
}

/** Live: new messages and whether the orchestrator is thinking (its run is queued or running). */
export function applyChatEvent(qc: QueryClient, event: BoardEvent): void {
  if (event.name === 'chat.message') {
    // HIVE-210: the chat is server-wide, so every open chat page gets the message
    for (const [key, s] of qc.getQueriesData<ChatState>({ queryKey: ['chat'] }))
      if (s) qc.setQueryData(key, appendMessage(s, event.data));
  }
  if (event.name === 'run.upserted' && event.data.role === 'orchestrator') {
    const busy = event.data.status === 'queued' || event.data.status === 'running';
    for (const [key, s] of qc.getQueriesData<ChatState>({ queryKey: ['chat'] }))
      if (s) qc.setQueryData(key, { ...s, busy });
  }
}

export function useSendChat(projectId: string, projectKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => chatApi.send(projectKey, body),
    onSuccess: (msg) =>
      qc.setQueryData<ChatState>(chatKey(projectId, projectKey), (s) =>
        s ? { ...appendMessage(s, msg), busy: true } : s,
      ),
    onError: (e) => toast.error('Nachricht nicht gesendet', e instanceof Error ? e.message : undefined),
  });
}

/** Splits a message into markdown text and image references (`attachment:<ticket>/<id>`), caught before link rendering. */
export function splitAttachmentRefs(text: string): (string | AttachmentRef)[] {
  const out: (string | AttachmentRef)[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(ATTACHMENT_REF_RE.source, 'g'))) {
    const ref = parseAttachmentRef(m[0]);
    if (!ref) continue;
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(ref);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Splits text into plain parts and ticket keys (HM-12) so the chat can link them. */
export function splitRefs(text: string): (string | { key: string })[] {
  const out: (string | { key: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push({ key: m[1]! });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
