import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { RunStart } from '@ab/shared';
import { RunManager, type SdkLike } from '@ab/shared/runner';
import { CONFIG, type AppConfig } from '../config';
import { TokenService } from '../runner/token.service';
import { RunsService } from './runs.service';

/** Loads the Agent SDK; swapped for a fake in tests. */
export const SERVER_SDK = Symbol('SERVER_SDK');
export type SdkLoader = () => Promise<SdkLike>;

export type ServerRequestHandler = (runId: string, method: string, params: unknown) => Promise<unknown>;

const REDACTED = '[entfernt]';

/** Replaces the token wherever it shows up in a JSON-able value (errors, replies, tool arguments). */
export function scrub<T>(value: T, token: string): T {
  if (value === undefined) return value;
  const escaped = JSON.stringify(token).slice(1, -1); // how the token looks inside a JSON string
  return JSON.parse(JSON.stringify(value).split(escaped).join(REDACTED)) as T;
}

/**
 * F-16: runs orchestrator and consultant in the server process. Same run loop, tools and permission policy
 * as the local agent (shared RunManager); only the transport differs: board tools are answered in-process.
 * The clear-text token lives in this closure for one run and is scrubbed from everything leaving it.
 */
@Injectable()
export class ServerRunnerService implements OnModuleInit {
  private readonly managers = new Map<string, RunManager>();
  private handler: ServerRequestHandler | null = null;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(SERVER_SDK) private readonly loadSdk: SdkLoader,
    private readonly tokens: TokenService,
    private readonly runs: RunsService,
  ) {}

  /** Runs that were active when the server stopped cannot continue: back to the queue. */
  async onModuleInit(): Promise<void> {
    await this.runs.requeueServerRuns();
  }

  /** Folder the (file-less) server runs work in; created on first use. */
  get workDir(): string {
    return join(this.config.dataDir, 'server-runs');
  }

  /** The board tool handler (AgentToolsService) registers itself here. */
  onRequest(handler: ServerRequestHandler): void {
    this.handler = handler;
  }

  /** Starts the SDK run in the background. Throws TokenError (no token in the message) when the token is unusable. */
  async start(payload: RunStart): Promise<void> {
    const token = await this.tokens.reveal();
    await mkdir(this.workDir, { recursive: true });
    const manager = new RunManager({
      sdk: async () => withToken(await this.loadSdk(), token),
      request: async (method, params) => {
        const send = () => this.handler!(payload.runId, method, scrub(params, token));
        if (method !== 'run.finished') return send();
        this.managers.delete(payload.runId);
        // delivered once: a stopped run is already closed, and a retry loop would keep the token in memory
        return send().catch(() => ({ ok: false }));
      },
      ensureWorktree: async () => {
        throw new Error('Server-Läufe arbeiten nicht in Git-Worktrees');
      },
      readFile: async () => {
        throw new Error('Server-Läufe haben keinen Dateizugriff');
      },
    });
    this.managers.set(payload.runId, manager);
    try {
      manager.start(payload);
    } catch (e) {
      this.managers.delete(payload.runId);
      throw e;
    }
  }

  stop(runId: string): boolean {
    return this.managers.get(runId)?.stop({ runId }).stopped ?? false;
  }
}

/** Hands the token to the SDK child process through its environment only. */
function withToken(sdk: SdkLike, token: string): SdkLike {
  return {
    ...sdk,
    tool: (...a) => sdk.tool(...a),
    createSdkMcpServer: (o) => sdk.createSdkMcpServer(o),
    query: ({ prompt, options }) =>
      sdk.query({ prompt, options: { ...options, env: childEnv(token) } }),
  };
}

/** What the Claude Code child process needs to start. Server secrets (APP_SECRET, DATABASE_URL, …) stay out. */
const CHILD_ENV = [
  'PATH',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'TMPDIR',
  'SystemRoot',
  'ComSpec',
  'LANG',
  'TZ',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'CLAUDE_CONFIG_DIR',
];

export function childEnv(token: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of CHILD_ENV) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return { ...out, CLAUDE_CODE_OAUTH_TOKEN: token };
}
