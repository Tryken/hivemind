import type { ConnectionState } from './status';

/** HIVE-199: why the app is offline. `updating` = the app itself is downloading or installing an update. */
export type OfflineReason = 'no-network' | 'server-unreachable' | 'token-invalid' | 'updating';

export interface ReasonInput {
  state: ConnectionState;
  networkOnline: boolean;
  updating: boolean;
}

/** Null while connected, connecting or not set up. An update in progress wins, then the token, then the network. */
export function offlineReason({ state, networkOnline, updating }: ReasonInput): OfflineReason | null {
  if (state !== 'offline' && state !== 'unauthorized') return null;
  if (updating) return 'updating';
  if (state === 'unauthorized') return 'token-invalid';
  return networkOnline ? 'server-unreachable' : 'no-network';
}

export const OFFLINE_TEXT: Record<OfflineReason, string> = {
  'no-network': 'Kein Netz',
  'server-unreachable': 'Server nicht erreichbar',
  'token-invalid': 'Token ungültig',
  'updating': 'Update läuft',
};

export interface ConnectionSnapshot {
  state: ConnectionState;
  reason: OfflineReason | null;
  reasonText: string | null;
  /** ISO timestamp of the last time the tunnel was online */
  lastConnected: string | null;
  lastConnectedText: string;
}

export function lastConnectedText(iso: string | null): string {
  if (!iso) return 'Noch nie verbunden';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Noch nie verbunden';
  return `Zuletzt verbunden: ${d.toLocaleString('de-DE')}`;
}

export interface MonitorOptions {
  load: () => string | null;
  save: (iso: string) => void;
  networkOnline: () => boolean;
  updating: () => boolean;
  /** restarts the tunnel */
  reconnect: () => void;
  now?: () => Date;
}

/** Keeps the connection state, derives the offline reason and persists "last connected". */
export class ConnectionMonitor {
  private state: ConnectionState = 'unconfigured';
  private last: string | null;

  constructor(private readonly o: MonitorOptions) {
    this.last = o.load();
  }

  setState(next: ConnectionState): void {
    // remember the moment the connection ends, so the stamp is not just the start of the session
    if (this.state === 'online' || next === 'online') this.stamp();
    this.state = next;
  }

  private stamp(): void {
    this.last = (this.o.now?.() ?? new Date()).toISOString();
    this.o.save(this.last);
  }

  reconnect(): void {
    this.o.reconnect();
  }

  snapshot(): ConnectionSnapshot {
    const reason = offlineReason({ state: this.state, networkOnline: this.o.networkOnline(), updating: this.o.updating() });
    return {
      state: this.state,
      reason,
      reasonText: reason ? OFFLINE_TEXT[reason] : null,
      lastConnected: this.last,
      lastConnectedText: lastConnectedText(this.last),
    };
  }
}
