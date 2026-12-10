import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  parseWsMessage,
  type Board,
  type BoardEvent,
  type Machine,
  type Notification,
  type TicketDetail,
} from '@ab/shared';
import { patchBoard, patchNotifications, patchTicketDetail } from '../board/logic';
import { keys } from '../api/board';
import { machineKeys, patchMachines } from '../api/machines';
import { applyRunEvent } from '../api/runs';
import { applyChatEvent } from '../api/chat';

/** Applies one event to every cached board and ticket; no refetch needed (F-41). */
export function applyEvent(qc: QueryClient, event: BoardEvent): void {
  for (const [key, board] of qc.getQueriesData<Board>({ queryKey: ['board'] })) {
    if (board) qc.setQueryData(key, patchBoard(board, event));
  }
  for (const [key, detail] of qc.getQueriesData<TicketDetail>({ queryKey: ['ticket'] })) {
    if (detail) qc.setQueryData(key, patchTicketDetail(detail, event));
  }
  const bell = qc.getQueryData<Notification[]>(keys.notifications);
  if (bell) qc.setQueryData(keys.notifications, patchNotifications(bell, event));
  if (event.name === 'project.upserted') void qc.invalidateQueries({ queryKey: keys.projects });
  if (event.name === 'ticket.upserted') void qc.invalidateQueries({ queryKey: ['archive'] });
  if (event.name === 'settings.changed') qc.setQueryData(keys.globalSettings, event.data);
  const machines = qc.getQueryData<Machine[]>(machineKeys.all);
  if (machines) qc.setQueryData(machineKeys.all, patchMachines(machines, event));
  applyRunEvent(qc, event);
  applyChatEvent(qc, event);
}

export function eventsUrl(loc: Pick<Location, 'protocol' | 'host'> = window.location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/api/events`;
}

/** Keeps one socket open while signed in; reconnects with backoff and refetches after a gap. */
export function useLiveEvents(enabled: boolean, makeSocket: (url: string) => WebSocket = (u) => new WebSocket(u)) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      socket = makeSocket(eventsUrl());
      socket.onopen = () => {
        if (attempt > 0) void qc.invalidateQueries();
        attempt = 0;
      };
      socket.onmessage = (e) => {
        const parsed = parseWsMessage(String(e.data));
        if (parsed.ok && parsed.message.type === 'event') applyEvent(qc, parsed.message.payload as BoardEvent);
      };
      socket.onclose = () => {
        if (stopped) return;
        attempt += 1;
        timer = setTimeout(connect, Math.min(30_000, 500 * 2 ** attempt));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [enabled, qc, makeSocket]);
}
