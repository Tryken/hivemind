import { execFile } from 'node:child_process';
import { access, cp, rm } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

import { CODEGRAPH_SERVER, codegraphToolNames, type CodegraphResult } from '@ab/shared/runner';

/** F-11/F-20: CodeGraph MCP as extra stdio tool source next to the board MCP (constants live in shared). */
export { CODEGRAPH_SERVER, codegraphToolNames, type CodegraphResult };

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

export interface PrepareDeps extends CodegraphDeps {
  /** Runs the codegraph CLI with args in cwd; resolves stdout, rejects on failure. */
  exec?: (cwd: string, args: string[]) => Promise<string>;
  copy?: (from: string, to: string) => Promise<void>;
  remove?: (p: string) => Promise<void>;
}

const defaultExec = (command: string) => (cwd: string, args: string[]) =>
  new Promise<string>((resolve, reject) => {
    // .cmd shims need a shell on Windows; args are fixed literals
    execFile(
      command,
      args,
      { cwd, windowsHide: true, shell: process.platform === 'win32', timeout: 600_000 },
      (err, out) => (err ? reject(err) : resolve(out)),
    );
  });

/**
 * HIVE-26: makes a current `.codegraph` available in `cwd` before the run. Best effort: every failure is
 * swallowed, `resolveCodegraph` then warns as before. Without a worktree (cwd === repoPath) the main repo
 * is initialised or synced; with one, the main repo's index is initialised if missing and synced/copied over.
 */
export async function prepareCodegraph(cwd: string, repoPath: string, deps: PrepareDeps = {}): Promise<void> {
  const exists = deps.exists ?? fileExists;
  const exec = deps.exec ?? defaultExec(codegraphConfig(deps.env ?? process.env, deps.platform).command);
  const copy = deps.copy ?? ((from, to) => cp(from, to, { recursive: true }));
  const remove = deps.remove ?? ((p) => rm(p, { recursive: true, force: true }));
  const hasSync = () =>
    exec(repoPath, ['--help']).then(
      (h) => /\bsync\b/.test(h),
      () => false,
    );
  try {
    const repoIndex = join(repoPath, '.codegraph');
    if (!(await exists(repoIndex))) await exec(repoPath, ['init']);
    else if (cwd === repoPath && (await hasSync())) await exec(repoPath, ['sync']);
    if (cwd === repoPath) return;
    const wtIndex = join(cwd, '.codegraph');
    if ((await exists(wtIndex)) && (await hasSync())) {
      await exec(cwd, ['sync']);
      return;
    }
    if (!(await exists(repoIndex))) return;
    await remove(wtIndex);
    await copy(repoIndex, wtIndex);
  } catch {
    /* binary missing or init failed: the run continues with the warning */
  }
}

/** Prepare, then resolve: the local runner's CodeGraph lookup. */
export async function prepareAndResolve(
  cwd: string,
  repoPath: string,
  deps: PrepareDeps = {},
): Promise<CodegraphResult> {
  await prepareCodegraph(cwd, repoPath, deps);
  return resolveCodegraph(cwd, deps);
}
