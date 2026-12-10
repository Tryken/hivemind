import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

/** F-11/F-20: CodeGraph MCP as extra stdio tool source next to the board MCP. */
export const CODEGRAPH_SERVER = 'codegraph';
/** `mcp__<server>` allows every tool of that server */
export const codegraphToolNames = [`mcp__${CODEGRAPH_SERVER}`];

export interface CodegraphConfig {
  command: string;
  args: string[];
}

/** Central config; override with CODEGRAPH_COMMAND / CODEGRAPH_ARGS (space separated). */
export function codegraphConfig(env: NodeJS.ProcessEnv = process.env, platform = process.platform): CodegraphConfig {
  return {
    command: env.CODEGRAPH_COMMAND || (platform === 'win32' ? 'codegraph.cmd' : 'codegraph'),
    args: env.CODEGRAPH_ARGS ? env.CODEGRAPH_ARGS.split(/\s+/).filter(Boolean) : ['serve', '--mcp'],
  };
}

export type CodegraphResult =
  | { ok: true; server: { type: 'stdio'; command: string; args: string[]; cwd: string } }
  | { ok: false; warning: string };

export interface CodegraphDeps {
  exists?: (path: string) => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const fileExists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Checks binary + project index; a miss yields a hint, never an error. */
export async function resolveCodegraph(cwd: string, deps: CodegraphDeps = {}): Promise<CodegraphResult> {
  const exists = deps.exists ?? fileExists;
  const env = deps.env ?? process.env;
  const cfg = codegraphConfig(env, deps.platform);
  const hasPath = /[\\/]/.test(cfg.command);
  const dirs = hasPath ? [''] : (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  let found = false;
  for (const d of dirs) {
    if (await exists(d ? join(d, cfg.command) : cfg.command)) {
      found = true;
      break;
    }
  }
  if (!found) return { ok: false, warning: 'CodeGraph nicht gefunden – bitte `codegraph init` ausführen' };
  if (!(await exists(join(cwd, '.codegraph'))))
    return { ok: false, warning: 'CodeGraph ist hier nicht initialisiert – bitte `codegraph init` ausführen' };
  return { ok: true, server: { type: 'stdio', command: cfg.command, args: cfg.args, cwd } };
}
