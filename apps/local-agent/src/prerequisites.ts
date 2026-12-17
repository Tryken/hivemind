import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { PrerequisiteResult } from '@ab/shared';

export const PREREQ_TIMEOUT_MS = 5000;

export type RunOutcome = { ok: true; stdout: string } | { ok: false; reason: 'missing' | 'timeout' | 'failed' };
export type RunFn = (command: string, args: string[], timeoutMs: number) => Promise<RunOutcome>;

export interface PrerequisiteDeps {
  run?: RunFn;
  isDir?: (path: string) => Promise<boolean>;
  exists?: (path: string) => Promise<boolean>;
  home?: string;
  platform?: NodeJS.Platform;
  timeoutMs?: number;
}

/**
 * Runs a fixed command. Command and args are constants of this module, never user input, so the
 * shell (needed for the Windows `.cmd` shims) cannot interpolate anything.
 */
export const runCommand: RunFn = (command, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, windowsHide: true, shell: process.platform === 'win32', maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (!err) return resolve({ ok: true, stdout: String(stdout) });
        const e = err as unknown as { code?: string | number; killed?: boolean };
        if (e.killed || e.code === 'ETIMEDOUT') return resolve({ ok: false, reason: 'timeout' });
        // not found: ENOENT directly, or exit code 1/127 from the Windows/POSIX shell
        if (e.code === 'ENOENT' || e.code === 1 || e.code === 127) return resolve({ ok: false, reason: 'missing' });
        resolve({ ok: false, reason: 'failed' });
      },
    );
  });

/** Cuts command output down to the version: first `x.y.z`-like token, else the first line (max 40 chars). */
export function parseVersion(output: string): string | undefined {
  const line = output.split(/\r?\n/).find((l) => l.trim());
  if (!line) return undefined;
  const m = /\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?/.exec(line);
  return m ? m[0] : line.trim().slice(0, 40);
}

interface Tool {
  id: 'git' | 'node' | 'pnpm' | 'gh' | 'codegraph';
  label: string;
  command: (platform: NodeJS.Platform) => string;
  hint: string;
  installCommand: string;
}

const win = (name: string) => (p: NodeJS.Platform) => (p === 'win32' ? `${name}.cmd` : name);
const plain = (name: string) => () => name;

const TOOLS: Tool[] = [
  {
    id: 'git',
    label: 'Git',
    command: plain('git'),
    hint: 'Git fehlt. Installiere es und starte die App danach neu.',
    installCommand: 'winget install Git.Git',
  },
  {
    id: 'node',
    label: 'Node',
    command: plain('node'),
    hint: 'Node fehlt. Installiere es und starte die App danach neu.',
    installCommand: 'winget install OpenJS.NodeJS.LTS',
  },
  {
    id: 'pnpm',
    label: 'pnpm',
    command: win('pnpm'),
    hint: 'pnpm fehlt. Installiere es mit npm.',
    installCommand: 'npm i -g pnpm',
  },
  {
    // Windows: gh.exe is found through PATH by the shell, so the plain name works there too
    id: 'gh',
    label: 'GitHub CLI',
    command: plain('gh'),
    hint: 'gh fehlt. Ohne die GitHub CLI scheitern Läufe beim Pushen und bei Pull Requests. Installiere sie und starte die App danach neu.',
    installCommand: 'winget install GitHub.cli',
  },
  {
    id: 'codegraph',
    label: 'CodeGraph',
    command: win('codegraph'),
    hint: 'CodeGraph fehlt. Installiere es mit npm.',
    installCommand: 'npm i -g @colbymchenry/codegraph',
  },
];

const CLAUDE_INSTALL = 'npm i -g @anthropic-ai/claude-code';

async function checkTool(tool: Tool, run: RunFn, platform: NodeJS.Platform, timeoutMs: number) {
  const r = await run(tool.command(platform), ['--version'], timeoutMs);
  return toResult(tool.id, tool.label, r, tool.hint, tool.installCommand);
}

function toResult(
  id: PrerequisiteResult['id'],
  label: string,
  r: RunOutcome,
  hint: string,
  installCommand: string,
): PrerequisiteResult {
  if (r.ok) return { id, label, status: 'ok', version: parseVersion(r.stdout) ?? 'unbekannt' };
  if (r.reason === 'missing') return { id, label, status: 'missing', hint, installCommand };
  const why = r.reason === 'timeout' ? 'Keine Antwort innerhalb von 5 Sekunden.' : 'Der Befehl ist fehlgeschlagen.';
  return { id, label, status: 'error', hint: `${label} konnte nicht geprüft werden. ${why}` };
}

/** Claude login: the `claude` command plus the existence of ~/.claude. The folder content is never read. */
async function checkClaude(
  run: RunFn,
  exists: (p: string) => Promise<boolean>,
  home: string,
  platform: NodeJS.Platform,
  timeoutMs: number,
): Promise<PrerequisiteResult> {
  const label = 'Claude-Login';
  const r = await run(platform === 'win32' ? 'claude.cmd' : 'claude', ['--version'], timeoutMs);
  if (!r.ok) return toResult('claude-login', label, r, 'Claude Code fehlt. Installiere es und melde dich mit `claude` an.', CLAUDE_INSTALL);
  const version = parseVersion(r.stdout) ?? 'unbekannt';
  if (!(await exists(join(home, '.claude')))) {
    return {
      id: 'claude-login',
      label,
      status: 'missing',
      version,
      hint: 'Du bist noch nicht angemeldet. Starte `claude` im Terminal und melde dich an.',
      installCommand: 'claude',
    };
  }
  return { id: 'claude-login', label, status: 'ok', version };
}

async function checkRepo(path: string, isDir: (p: string) => Promise<boolean>): Promise<PrerequisiteResult> {
  const base = { id: 'repo-path' as const, label: 'Repo-Pfad', detail: path };
  if (await isDir(path)) return { ...base, status: 'ok' };
  return { ...base, status: 'missing', hint: 'Der Ordner existiert nicht. Klone das Repository an diesen Pfad.' };
}

const fileExists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
const dirExists = (p: string) =>
  stat(p).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** Runs every check in parallel; one failing check never aborts the others. */
export async function checkPrerequisites(repoPaths: string[], deps: PrerequisiteDeps = {}): Promise<PrerequisiteResult[]> {
  const run = deps.run ?? runCommand;
  const platform = deps.platform ?? process.platform;
  const timeoutMs = deps.timeoutMs ?? PREREQ_TIMEOUT_MS;
  const exists = deps.exists ?? fileExists;
  const isDir = deps.isDir ?? dirExists;
  const home = deps.home ?? homedir();
  const unique = [...new Set(repoPaths)];
  return Promise.all([
    ...TOOLS.map((t) => checkTool(t, run, platform, timeoutMs)),
    checkClaude(run, exists, home, platform, timeoutMs),
    ...unique.map((p) => checkRepo(p, isDir)),
  ]);
}

/** Number of unmet prerequisites (missing or not checkable) for the tray warning. */
export const unmetCount = (results: PrerequisiteResult[]) => results.filter((r) => r.status !== 'ok').length;

export function trayTooltip(base: string, unmet: number): string {
  if (unmet === 0) return base;
  return `${base} · ${unmet} ${unmet === 1 ? 'Voraussetzung fehlt' : 'Voraussetzungen fehlen'}`;
}
