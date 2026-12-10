import { randomUUID } from 'node:crypto';
import { serializeWsMessage, TUNNEL_CLOSE, type WsMessage } from '@ab/shared';

/** The part of a socket the hub needs; lets tests use plain objects. */
export interface MachineLink {
  send(data: string): void;
  close(code: number, reason: string): void;
}

export class MachineRpcError extends Error {
  constructor(
    readonly code: 'machine_offline' | 'timeout' | 'remote_error',
    message: string,
  ) {
    super(message);
  }
}

interface Pending {
  machineId: string;
  link: MachineLink;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type ResponsePayload = Extract<WsMessage, { type: 'response' }>['payload'];

/**
 * F-31 relay: one live link per machine, request/response correlated by message id.
 * A second connection with the same token replaces the first (app restart, flaky network).
 */
export class MachineHub {
  private readonly links = new Map<string, MachineLink>();
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly defaultTimeoutMs = 10_000) {}

  attach(machineId: string, link: MachineLink): void {
    const old = this.links.get(machineId);
    if (old && old !== link) {
      this.failPending(old, 'machine_offline', 'Verbindung wurde ersetzt');
      old.close(TUNNEL_CLOSE.replaced, 'replaced');
    }
    this.links.set(machineId, link);
  }

  /** Returns true when this link was the current one (status really changed). */
  detach(machineId: string, link: MachineLink): boolean {
    this.failPending(link, 'machine_offline', 'Rechner ist offline');
    if (this.links.get(machineId) !== link) return false;
    this.links.delete(machineId);
    return true;
  }

  /** Revocation: drop the link and tell the app why. */
  kick(machineId: string): void {
    const link = this.links.get(machineId);
    if (!link) return;
    this.detach(machineId, link);
    link.close(TUNNEL_CLOSE.revoked, 'revoked');
  }

  isOnline(machineId: string): boolean {
    return this.links.has(machineId);
  }

  call(machineId: string, method: string, params?: unknown, timeoutMs = this.defaultTimeoutMs): Promise<unknown> {
    const link = this.links.get(machineId);
    if (!link) return Promise.reject(new MachineRpcError('machine_offline', 'Rechner ist offline'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new MachineRpcError('timeout', `Keine Antwort auf ${method}`));
      }, timeoutMs);
      this.pending.set(id, { machineId, link, resolve, reject, timer });
      link.send(serializeWsMessage({ id, type: 'request', payload: { method, params } }));
    });
  }

  /** A response only settles a request that was sent to the same machine. */
  handleResponse(machineId: string, id: string, payload: ResponsePayload): void {
    const p = this.pending.get(id);
    if (!p || p.machineId !== machineId) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (payload.ok) p.resolve(payload.result);
    else p.reject(new MachineRpcError('remote_error', payload.error.message));
  }

  private failPending(link: MachineLink, code: MachineRpcError['code'], message: string): void {
    for (const [id, p] of this.pending) {
      if (p.link !== link) continue;
      this.pending.delete(id);
      clearTimeout(p.timer);
      p.reject(new MachineRpcError(code, message));
    }
  }
}
