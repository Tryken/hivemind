import { z } from 'zod';
import { WAIT_COLUMN_NAME, LEGACY_WAIT_COLUMN_NAME } from './board';

/**
 * HIVE-208: permission levels per area (security-critical, 100% tests). What an agent may do is data, not a list of
 * role names in the code: every role gets a grant (from a template, optionally overridden per project), and every
 * tool call is checked against it. Missing area = level `none`; unknown tool = denied.
 */
export const PERMISSION_AREAS = ['board', 'code', 'ci', 'commands', 'agents'] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

/** Levels per area, lowest first; a higher level includes the lower ones. */
export const AREA_LEVELS = {
  /** read: look at tickets · work: the own ticket (comment, move, ask) · manage: the whole board of the project */
  board: ['none', 'read', 'work', 'manage'],
  /** read · write: edit files in the own worktree · publish: push the ticket branch · merge: push the base branch */
  code: ['none', 'read', 'write', 'publish', 'merge'],
  /** read: CI status · run: start workflows */
  ci: ['none', 'read', 'run'],
  /** builtin: git/pnpm basics · allowlist: plus the project's approved command prefixes */
  commands: ['none', 'builtin', 'allowlist'],
  /** read: see runs · start: start agents · control: start and stop */
  agents: ['none', 'read', 'start', 'control'],
} as const satisfies Record<PermissionArea, readonly string[]>;

/** "Erweitert": single rights outside the level scheme. */
export const ADVANCED_RIGHTS = ['split_ticket', 'record_decision', 'request_permission', 'design_files'] as const;
export type AdvancedRight = (typeof ADVANCED_RIGHTS)[number];

export const PermissionGrantSchema = z.object({
  levels: z.record(z.enum(PERMISSION_AREAS), z.string()).default({}),
  rights: z.array(z.enum(ADVANCED_RIGHTS)).default([]),
  /** column names a ticket may be moved into; null = every column */
  targetColumns: z.array(z.string().min(1).max(60)).nullable().default(null),
});
export type PermissionGrant = z.infer<typeof PermissionGrantSchema>;

export interface GrantTemplate extends PermissionGrant {
  label: string;
}

const WAIT = WAIT_COLUMN_NAME;

/** Starter templates; keyed by name, so the role a run has simply selects its template. */
export const GRANT_TEMPLATES: Record<string, GrantTemplate> = {
  orchestrator: {
    label: 'Orchestrator',
    levels: { board: 'manage', code: 'none', ci: 'run', commands: 'none', agents: 'control' },
    rights: [],
    targetColumns: null,
  },
  consultant: {
    label: 'Consultant',
    levels: { board: 'work', code: 'read', ci: 'none', commands: 'none', agents: 'none' },
    rights: ['split_ticket'],
    targetColumns: ['Bereit', 'Design', WAIT],
  },
  developer: {
    label: 'Entwickler',
    levels: { board: 'work', code: 'publish', ci: 'run', commands: 'allowlist', agents: 'none' },
    rights: ['record_decision', 'request_permission'],
    targetColumns: ['Bereit', 'Design', 'In Arbeit', 'Review', WAIT],
  },
  reviewer: {
    label: 'Reviewer',
    levels: { board: 'work', code: 'merge', ci: 'read', commands: 'builtin', agents: 'none' },
    rights: ['request_permission'],
    targetColumns: ['Bereit', 'Bereit zum Testen', WAIT],
  },
  designer: {
    label: 'Designer',
    levels: { board: 'work', code: 'publish', ci: 'run', commands: 'builtin', agents: 'none' },
    rights: ['design_files', 'request_permission'],
    targetColumns: ['Bereit', WAIT],
  },
};

/** The grant of a role: stored override (per project) over the template of that name; unknown role = nothing. */
export function resolveGrant(role: string, override?: unknown): PermissionGrant {
  const base = Object.hasOwn(GRANT_TEMPLATES, role) ? GRANT_TEMPLATES[role]! : { levels: {}, rights: [], targetColumns: [] };
  const o = PermissionGrantSchema.partial().safeParse(override ?? {});
  const own = o.success ? o.data : {};
  return {
    levels: { ...base.levels, ...(own.levels ?? {}) },
    rights: own.rights ?? base.rights,
    targetColumns: own.targetColumns !== undefined ? own.targetColumns : base.targetColumns,
  };
}

export function levelOf(grant: PermissionGrant, area: PermissionArea): string {
  const l = grant.levels[area];
  return l && (AREA_LEVELS[area] as readonly string[]).includes(l) ? l : 'none';
}

/** True if the grant reaches `level` in `area` (an unknown level never counts). */
export function hasLevel(grant: PermissionGrant, area: PermissionArea, level: string): boolean {
  const order = AREA_LEVELS[area] as readonly string[];
  const need = order.indexOf(level);
  return need > 0 && order.indexOf(levelOf(grant, area)) >= need;
}

export function hasRight(grant: PermissionGrant, right: AdvancedRight): boolean {
  return grant.rights.includes(right);
}

/** Moving into a column: names compare case-insensitively; the old wait column name counts as the new one. */
export function mayMoveTo(grant: PermissionGrant, column: string): boolean {
  if (grant.targetColumns === null) return true;
  const norm = (s: string) => {
    const n = s.trim().toLowerCase();
    return n === LEGACY_WAIT_COLUMN_NAME.toLowerCase() ? WAIT.toLowerCase() : n;
  };
  const wanted = norm(column);
  return grant.targetColumns.some((c) => norm(c) === wanted);
}

type Need = { area: PermissionArea; level: string } | { right: AdvancedRight } | { open: true };

/** What each board tool needs; a method that is not listed is denied. Doc reads are open to every run. */
export const TOOL_NEEDS: Record<string, Need> = {
  'docs.search': { open: true },
  'docs.expand': { open: true },
  'docs.toc': { open: true },
  'docs.index': { area: 'code', level: 'read' },
  'docs.record_decision': { right: 'record_decision' },
  'board.get_ticket': { area: 'board', level: 'read' },
  'board.get_comment': { area: 'board', level: 'read' },
  'board.comment': { area: 'board', level: 'work' },
  'board.update_ticket': { area: 'board', level: 'work' },
  'board.set_points': { area: 'board', level: 'work' },
  'board.move_status': { area: 'board', level: 'work' },
  'board.set_dependency': { area: 'board', level: 'work' },
  'board.attach_file': { area: 'board', level: 'work' },
  'board.get_screenshot': { area: 'board', level: 'read' },
  'board.report_progress': { area: 'board', level: 'work' },
  'board.ask_user': { area: 'board', level: 'work' },
  'board.request_permission': { right: 'request_permission' },
  'board.split_ticket': { right: 'split_ticket' },
  'board.list_tickets': { area: 'board', level: 'manage' },
  'board.list_attachments': { area: 'board', level: 'manage' },
  'board.read_ticket': { area: 'board', level: 'manage' },
  'board.edit_ticket': { area: 'board', level: 'manage' },
  'board.create_tickets': { area: 'board', level: 'manage' },
  'board.set_ticket_dependency': { area: 'board', level: 'manage' },
  'board.start_agent': { area: 'agents', level: 'start' },
  'board.stop_agent': { area: 'agents', level: 'control' },
};

/** Tools that work on the whole project instead of the run's own ticket. */
export const isProjectTool = (method: string): boolean => {
  const n = Object.hasOwn(TOOL_NEEDS, method) ? TOOL_NEEDS[method] : undefined;
  return !!n && 'area' in n && (n.area === 'agents' || (n.area === 'board' && n.level === 'manage'));
};

/** Connector tools (`orch.*`) need board management, plus the agent level for starting/stopping. */
export function mayUseOp(grant: PermissionGrant, op: string): boolean {
  if (!hasLevel(grant, 'board', 'manage')) return false;
  if (op === 'start_agent') return hasLevel(grant, 'agents', 'start');
  if (op === 'stop_agent') return hasLevel(grant, 'agents', 'control');
  return true;
}

export function mayUseTool(grant: PermissionGrant, method: string): boolean {
  const need = Object.hasOwn(TOOL_NEEDS, method) ? TOOL_NEEDS[method]! : undefined;
  if (!need) return false;
  if ('open' in need) return true;
  if ('right' in need) return hasRight(grant, need.right);
  return hasLevel(grant, need.area, need.level);
}
