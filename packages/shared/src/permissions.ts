import { isAbsolute, relative, resolve, sep } from 'node:path';
import { GIT_PUSH, SHELL_META, type RunRole } from './agents';

/**
 * Agent permissions (critical, 100% tests). Every tool call of a run goes through `decide`.
 * Default is deny: only listed tools, only inside the run's folder, Bash only for allowed command prefixes.
 * Shared by the local agent and the server runner (F-16) so both apply the same policy (F-11).
 * Node-only: import via `@ab/shared/permissions`, not from the browser-facing index.
 */
export interface PermissionContext {
  /** the run's working folder (worktree for developers, repo for consultants) */
  root: string;
  role: RunRole;
  /** built-in tools enabled for this role (from the agent config) */
  tools: string[];
  /** allowed Bash command prefixes, e.g. "pnpm test" */
  commands: string[];
  /** the one branch this run may push to (only `git push origin HEAD:<pushTarget>`); unset = no push */
  pushTarget?: string;
  /** base branch; pushing to it is reserved for the reviewer */
  baseBranch?: string;
  /** HIVE-113: the human allowed this run to look at images (tag `bild-ansehen` or comment) */
  viewImages?: boolean;
  /** HIVE-161: absolute paths of files this run created via Write (per run; enables `rm` of exactly these) */
  createdFiles?: Set<string>;
  /** HIVE-161: true if the absolute path exists before a Write (then it is not "created by the run") */
  fileExists?: (absPath: string) => boolean;
  /** path module to use; tests pass posix or win32 */
  path?: { isAbsolute: typeof isAbsolute; relative: typeof relative; resolve: typeof resolve; sep: string };
}

export type Decision = { behavior: 'allow' } | { behavior: 'deny'; message: string };

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;
/** Folders agents never touch: dependencies, git internals, Unity caches. */
const BLOCKED_DIRS = ['node_modules', '.git', 'Library', 'Temp', 'Logs', 'obj'];

/**
 * HIVE-34: design files only the designer (and the human) may change. Central list; prefix match on the
 * project-relative path (forward slashes).
 */
export const DESIGN_PATHS: readonly string[] = ['design/', 'packages/ui/src/'];
export function isDesignPath(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  return DESIGN_PATHS.some((d) => norm.startsWith(d));
}

/** Developer and designer push only the ticket branch, the reviewer only the base branch; everyone else never pushes. */
export function pushTargetFor(role: RunRole, ticketBranch: string, baseBranch: string): string | undefined {
  if (role === 'developer' || role === 'designer') return ticketBranch && ticketBranch !== baseBranch ? ticketBranch : undefined;
  if (role === 'reviewer') return baseBranch;
  return undefined;
}

const deny = (message: string): Decision => ({ behavior: 'deny', message });
const allow: Decision = { behavior: 'allow' };

function pathOf(input: Record<string, unknown>): string | undefined {
  for (const k of ['file_path', 'path', 'notebook_path']) if (typeof input[k] === 'string') return input[k] as string;
  return undefined;
}

/** Inside root, not in a blocked folder, not a Unity .meta file (when writing). */
export function checkPath(ctx: PermissionContext, p: string, write: boolean): Decision {
  const path = ctx.path ?? { isAbsolute, relative, resolve, sep };
  const full = path.resolve(ctx.root, p);
  const rel = path.relative(ctx.root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return deny(`Pfad außerhalb des Projekts: ${p}`);
  const parts = rel.split(path.sep);
  if (parts.some((part) => BLOCKED_DIRS.includes(part))) return deny(`Ordner gesperrt: ${p}`);
  if (write && rel.endsWith('.meta')) return deny('Unity-.meta-Dateien werden nicht von Agenten geändert');
  if (write && ctx.role === 'developer' && isDesignPath(rel))
    return deny(`Design-Dateien ändert nur der Designer: ${p}. Gestaltungsfragen gehen zuerst an den Designer.`);
  // design/ (Entwürfe) is writable only by the designer (and the human); every other role is locked out.
  if (write && ctx.role !== 'designer' && parts[0] === 'design')
    return deny('Der Ordner design/ ist schreibgeschützt (Entwürfe ändert nur der Designer oder der Mensch)');
  if (write && ctx.role === 'designer' && !isDesignPath(rel)) return deny(`Der Designer ändert nur Design-Dateien: ${p}`);
  return allow;
}

export function checkCommand(ctx: PermissionContext, command: string): Decision {
  const c = command.trim();
  if (SHELL_META.test(c)) return deny('Verkettung, Umleitung und Unterbefehle sind nicht erlaubt');
  if (GIT_PUSH.test(c)) {
    const mayPush = ctx.role === 'reviewer' || ((ctx.role === 'developer' || ctx.role === 'designer') && ctx.pushTarget !== ctx.baseBranch);
    if (mayPush && ctx.pushTarget && c === `git push origin HEAD:${ctx.pushTarget}`) return allow;
    return deny(ctx.pushTarget ? `Nur git push origin HEAD:${ctx.pushTarget} ist erlaubt` : 'git push macht der Mensch');
  }
  if (builtinCommands(ctx).includes(c) || isScreenshotCommand(ctx, c) || isDiagnosticCommand(ctx, c) || isGeneratedConflictCommand(ctx, c) || isStandardGrantCommand(ctx, c))
    return allow;
  const ok = ctx.commands.some((prefix) => c === prefix || c.startsWith(`${prefix} `));
  return ok
    ? allow
    : deny(
        `Befehl nicht freigegeben: ${c.split(' ').slice(0, 3).join(' ')}. Bitte den Menschen über request_permission um Freigabe.`,
      );
}

/** HIVE-222: generated files whose merge conflicts every role may resolve itself (they are regenerated anyway). */
export function isGeneratedPath(p: string): boolean {
  const norm = p.replace(/^\.\//, '');
  if (norm.split('/').includes('..') || /[\s'"*?[\]$`~\\]/.test(norm)) return false;
  return norm.startsWith('apps/web/e2e/__screenshots__/') || /(^|\/)diff-report\.txt$/.test(norm);
}

const CONFLICT_CMDS: RegExp[] = [
  /^git checkout --(?:ours|theirs) (?:-- )?(\S+(?: \S+)*)$/,
  /^git checkout HEAD -- (\S+(?: \S+)*)$/,
  /^git restore --source=(?:HEAD|MERGE_HEAD) (?:--staged |--worktree )*(?:-- )?(\S+(?: \S+)*)$/,
  /^git restore --(?:ours|theirs) (?:-- )?(\S+(?: \S+)*)$/,
  /^git add (?:-- )?(\S+(?: \S+)*)$/,
  /^git rm (?:--cached )?(?:-- )?(\S+(?: \S+)*)$/,
];

/** HIVE-229: read-only git/gh commands (see STANDARD_GRANT_GROUPS). Arguments are checked token by token. */
const GIT_READ = /^git (?:show|log|diff|ls-tree|status|merge-base)(?: (\S+(?: \S+)*))?$/;
/** HIVE-255: fetching any branch only updates origin/* refs (read); merge, checkout and push stay restricted. */
const GIT_FETCH_BRANCH = /^git fetch origin ([A-Za-z0-9_][A-Za-z0-9_./-]*)$/;
const GIT_READ_BAD_FLAG = /^(?:--output|--ext-diff|--textconv|--no-index|--open-files-in-pager|-O|--exec)/;
const GIT_READ_TOKEN = /^[A-Za-z0-9_./:@^~=,+-]+$/;
const GH_RUN_LIST = /^gh run list(?: --limit [0-9]{1,2})?$/;
const GH_RUN_VIEW = /^gh run view [0-9]{1,20}(?: --log-failed| --log| --exit-status)?$/;

function isGitReadCommand(c: string): boolean {
  const m = GIT_READ.exec(c);
  if (!m) return false;
  if (!m[1]) return true;
  return m[1].split(' ').every((t) => {
    if (GIT_READ_BAD_FLAG.test(t)) return false;
    if (!GIT_READ_TOKEN.test(t) || t.startsWith('/')) return false;
    return !t.split('/').includes('..');
  });
}

/** HIVE-229: harmless reads that developer, reviewer and designer run without a permission request. */
export function isStandardGrantCommand(ctx: Pick<PermissionContext, 'role'>, c: string): boolean {
  if (ctx.role !== 'developer' && ctx.role !== 'reviewer' && ctx.role !== 'designer') return false;
  const fetch = GIT_FETCH_BRANCH.exec(c);
  if (fetch) return !fetch[1]!.split('/').includes('..');
  return isGitReadCommand(c) || GH_RUN_LIST.test(c) || GH_RUN_VIEW.test(c);
}

/**
 * HIVE-224: the screenshot workflow no longer commits its diagnose folder. Branches that still carry it (tracked
 * or as untracked leftovers) may drop exactly this folder; nothing else is deleted by these two commands.
 */
const DIAG_CLEANUP: readonly string[] = ['git rm -r apps/web/e2e/_diag', 'git clean -f -- apps/web/e2e/_diag'];

/**
 * HIVE-222: resolving a merge conflict in a generated file (checkout --ours/--theirs, restore, add) for developer,
 * reviewer and designer, only for one file under the screenshot folder or a diff-report.txt. Finishing the merge
 * is `git commit --no-edit`.
 */
export function isGeneratedConflictCommand(ctx: Pick<PermissionContext, 'role'>, c: string): boolean {
  if (ctx.role !== 'developer' && ctx.role !== 'reviewer' && ctx.role !== 'designer') return false;
  if (c === 'git commit --no-edit') return true;
  if (DIAG_CLEANUP.includes(c)) return true;
  for (const re of CONFLICT_CMDS) {
    const m = re.exec(c);
    if (m) return m[1]!.split(' ').every(isGeneratedPath);
  }
  return false;
}

export const SCREENSHOT_WORKFLOW ='update-screenshots.yml';

/** HIVE-156: the one dispatch command developer and designer may run (always from dev, for their own branch). */
export function screenshotDispatchCommand(branch: string): string {
  return `gh workflow run ${SCREENSHOT_WORKFLOW} --ref dev -f branch=${branch}`;
}

const RUN_LIST = new RegExp(`^gh run list --workflow[ =]${SCREENSHOT_WORKFLOW.replace('.', '\\.')}(?: --limit [0-9]{1,2})?$`);
const RUN_ID = /^gh run (?:view|watch) [0-9]{1,20}(?: --exit-status| --log-failed)?$/;
const RM_CMD = /^rm(?: -f)? ([^\s'"*?[\]$`~]+)$/;

/**
 * HIVE-161: harmless diagnostics for developer/designer without a permission request:
 * `pnpm store path`, `gh run list --branch <own branch>` (exact match, no prefix), and `rm` of a single file
 * this run created itself (tracked in ctx.createdFiles by `decide` on Write), inside the worktree only.
 * No recursive flags and no folders, so junctions and node_modules are never touched.
 */
export function isDiagnosticCommand(ctx: PermissionContext, c: string): boolean {
  if (ctx.role !== 'developer' && ctx.role !== 'designer') return false;
  if (c === 'pnpm store path') return true;
  const own = ctx.pushTarget && ctx.pushTarget !== ctx.baseBranch ? ctx.pushTarget : undefined;
  const list = /^gh run list --branch (\S+)(?: --limit [0-9]{1,2})?$/.exec(c);
  if (list) return list[1] === own;
  const rm = RM_CMD.exec(c);
  if (!rm) return false;
  const p = rm[1]!;
  if (/[\\/]$/.test(p) || checkPath(ctx, p, true).behavior !== 'allow') return false;
  const path = ctx.path ?? { isAbsolute, relative, resolve, sep };
  return ctx.createdFiles?.has(path.resolve(ctx.root, p)) === true;
}

/**
 * HIVE-156: screenshot workflow for developer/designer: dispatch for the own ticket branch only, plus read-only
 * run list/view/watch. Other branches and other workflows stay behind the allowlist.
 */
export function isScreenshotCommand(ctx: Pick<PermissionContext, 'role' | 'baseBranch' | 'pushTarget'>, c: string): boolean {
  if (ctx.role !== 'developer' && ctx.role !== 'designer') return false;
  if (!ctx.pushTarget || ctx.pushTarget === ctx.baseBranch) return false;
  return c === screenshotDispatchCommand(ctx.pushTarget) || RUN_LIST.test(c) || RUN_ID.test(c);
}

/**
 * Exact commands developer and reviewer always need to bring a ticket branch up to date, whatever the
 * project config lists: fetch, merge the base in (or abort it) and reinstall from the lockfile.
 * Exact matches only, so `pnpm install <pkg>` (adds a dependency) stays behind the allowlist.
 */
export function builtinCommands(ctx: Pick<PermissionContext, 'role' | 'baseBranch' | 'pushTarget'>): string[] {
  if (ctx.role !== 'developer' && ctx.role !== 'reviewer' && ctx.role !== 'designer') return [];
  const base = ctx.baseBranch ? [`git merge origin/${ctx.baseBranch}`, `git merge --no-edit origin/${ctx.baseBranch}`] : [];
  // CI commits screenshot references onto the ticket branch: merging it back must never need a permission request
  const own =
    ctx.pushTarget && ctx.pushTarget !== ctx.baseBranch
      ? [`git fetch origin ${ctx.pushTarget}`, `git merge origin/${ctx.pushTarget}`, `git merge --no-edit origin/${ctx.pushTarget}`]
      : [];
  return [
    'git fetch',
    'git fetch origin',
    ...(ctx.baseBranch ? [`git fetch origin ${ctx.baseBranch}`] : []),
    ...base,
    ...own,
    'git merge --abort',
    'git status',
    'git log',
    'pnpm install',
    'pnpm i',
    'pnpm install --frozen-lockfile',
    'pnpm i --frozen-lockfile',
    'pnpm install --frozen-lockfile --prefer-offline',
  ];
}

export function decide(ctx: PermissionContext, tool: string, input: Record<string, unknown>): Decision {
  if (tool.startsWith('mcp__board__')) return allow;
  // Claude Design artifacts (canvas on claude.ai, private to the user's account): only the designer
  if (tool === 'Artifact') return ctx.role === 'designer' ? allow : deny('Nur der Designer darf Design-Artefakte anlegen');
  if (!ctx.tools.includes(tool)) return deny(`Werkzeug ${tool} ist für diese Rolle nicht freigegeben`);
  if (READ_TOOLS.has(tool)) {
    const p = pathOf(input);
    // HIVE-113: images only go into the context when the human asked for it (tag or comment)
    if (tool === 'Read' && p && !ctx.viewImages && IMAGE_FILE.test(p))
      return deny('Bilder werden nicht gelesen. Hänge sie mit attach_file an das Ticket an.');
    return p ? checkPath(ctx, p, false) : allow; // no path = search in root
  }
  if (WRITE_TOOLS.has(tool)) {
    if (ctx.role !== 'developer' && ctx.role !== 'designer') return deny('Nur Entwickler und Designer dürfen Dateien ändern');
    const p = pathOf(input);
    if (!p) return deny('Pfad fehlt');
    const d = checkPath(ctx, p, true);
    // HIVE-161: remember files this run created (Write on a path that did not exist) so it may rm them later
    if (d.behavior === 'allow' && tool === 'Write' && ctx.createdFiles) {
      const path = ctx.path ?? { isAbsolute, relative, resolve, sep };
      const full = path.resolve(ctx.root, p);
      if (!ctx.fileExists?.(full)) ctx.createdFiles.add(full);
    }
    return d;
  }
  if (tool === 'Bash') {
    if (ctx.role !== 'developer' && ctx.role !== 'reviewer' && ctx.role !== 'designer')
      return deny('Nur Entwickler, Designer und Reviewer dürfen Befehle ausführen');
    return typeof input.command === 'string' ? checkCommand(ctx, input.command) : deny('Befehl fehlt');
  }
  return deny(`Werkzeug ${tool} wird nicht unterstützt`);
}
