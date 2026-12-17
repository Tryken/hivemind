import { parseWsMessage, serializeWsMessage, TUNNEL_CLOSE } from '@ab/shared';
import type { ConnectionState } from './status';

/** The part of a `ws` socket the client uses; tests pass a fake. */
export interface TunnelSocket {
  on(event: 'open', cb: () => void): void;
  on(event: 'message', cb: (data: unknown) => void): void;
  on(event: 'close', cb: (code: number) => void): void;
  on(event: 'error', cb: (err: Error) => void): void;
  send(data: string): void;
  close(): void;
}

export type Handler = (params: unknown) => unknown | Promise<unknown>;

export interface TunnelOptions {
  url: string;
  token: string;
  appVersion: string;
  /** Opens a socket with the Authorization header (ws package in the app). */
  connect: (url: string, headers: Record<string, string>) => TunnelSocket;
  handlers: Record<string, Handler>;
  onState: (state: ConnectionState) => void;
  keepAliveMs?: number;
  timers?: {
    setTimeout: typeof setTimeout;
    clearTimeout: typeof clearTimeout;
    setInterval: typeof setInterval;
    clearInterval: typeof clearInterval;
  };
}

/** Retry pace while the server does not know the token yet. */
export const UNAUTHORIZED_RETRY_MS = 15_000;

/** 1 s, 2 s, 4 s … capped at 30 s */
export const backoffMs = (attempt: number): number => Math.min(30_000, 1000 * 2 ** attempt);

/** HIVE-223: first retry right away, then 1 s, 2 s, 4 s … capped at 30 s; never gives up */
export const retryDelayMs = (attempt: number): number => (attempt === 0 ? 0 : backoffMs(attempt - 1));

/**
 * F-31 / F-33: outbound tunnel to the server. Reconnects with backoff; an unknown or revoked token
 * is retried every 15 s so registering the machine in the server UI connects it without a restart.
 */
export class TunnelClient {
  private socket: TunnelSocket | null = null;
  private attempt = 0;
  private stopped = true;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private readonly t: NonNullable<TunnelOptions['timers']>;
  private connected = false;
  private seq = 0;
  private readonly pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly o: TunnelOptions) {
    this.t = o.timers ?? { setTimeout, clearTimeout, setInterval, clearInterval };
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  /** machine → server request (board tools, run results). Rejects when offline or without answer. */
  request(method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> {
    const s = this.socket;
    if (!s || !this.connected) return Promise.reject(new Error('Keine Verbindung zum Server'));
    const id = `c${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = this.t.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Keine Antwort vom Server auf ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      s.send(serializeWsMessage({ id, type: 'request', payload: { method, params } }));
    });
  }

  private failPending(): void {
    for (const [id, p] of this.pending) {
      this.t.clearTimeout(p.timer);
      p.reject(new Error('Verbindung zum Server getrennt'));
      this.pending.delete(id);
    }
  }

  stop(): void {
    this.connected = false;
    this.failPending();
    this.stopped = true;
    if (this.retry) this.t.clearTimeout(this.retry);
    this.retry = null;
    this.stopKeepAlive();
    const s = this.socket;
    this.socket = null;
    s?.close();
  }

  private open(): void {
    this.o.onState('connecting');
    const s = this.o.connect(this.o.url, { authorization: `Bearer ${this.o.token}` });
    this.socket = s;
    s.on('open', () => {
      if (this.socket !== s) return;
      this.attempt = 0;
      this.connected = true;
      this.o.onState('online');
      s.send(serializeWsMessage({ id: 'hello', type: 'hello', payload: { appVersion: this.o.appVersion } }));
      this.keepAlive = this.t.setInterval(
        () => s.send(serializeWsMessage({ id: 'ka', type: 'ping', payload: { sentAt: Date.now() } })),
        this.o.keepAliveMs ?? 25_000,
      );
    });
    s.on('message', (data) => void this.onMessage(s, String(data)));
    s.on('error', () => {
      /* a close event always follows */
    });
    s.on('close', (code) => {
      if (this.socket !== s) return;
      this.socket = null;
      this.connected = false;
      this.failPending();
      this.stopKeepAlive();
      if (this.stopped) return;
      // Not (yet) registered or revoked: the token is usually pasted into the server UI after the app
      // started, so keep asking at a calm pace instead of giving up.
      const rejected = code === TUNNEL_CLOSE.unauthorized || code === TUNNEL_CLOSE.revoked;
      this.o.onState(rejected ? 'unauthorized' : 'offline');
      this.retry = this.t.setTimeout(
        () => {
          this.retry = null;
          if (!this.stopped) this.open();
        },
        rejected ? UNAUTHORIZED_RETRY_MS : retryDelayMs(this.attempt++),
      );
    });
  }

  private async onMessage(s: TunnelSocket, raw: string): Promise<void> {
    const parsed = parseWsMessage(raw);
    if (!parsed.ok) return;
    if (parsed.message.type === 'response') {
      const p = this.pending.get(parsed.message.id);
      if (!p) return;
      this.pending.delete(parsed.message.id);
      this.t.clearTimeout(p.timer);
      const r = parsed.message.payload;
      if (r.ok) p.resolve(r.result);
      else p.reject(new Error(r.error.message));
      return;
    }
    if (parsed.message.type !== 'request') return;
    const { id, payload } = parsed.message;
    const handler = this.o.handlers[payload.method];
    let reply;
    if (!handler) {
      reply = {
        ok: false as const,
        error: { code: 'unknown_method', message: `Unbekannte Methode ${payload.method}` },
      };
    } else {
      try {
        reply = { ok: true as const, result: await handler(payload.params) };
      } catch (e) {
        reply = {
          ok: false as const,
          error: { code: 'handler_error', message: e instanceof Error ? e.message : String(e) },
        };
      }
    }
    if (this.socket === s) s.send(serializeWsMessage({ id, type: 'response', payload: reply }));
  }

  private stopKeepAlive(): void {
    if (this.keepAlive) this.t.clearInterval(this.keepAlive);
    this.keepAlive = null;
  }
}
