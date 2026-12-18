import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { z } from 'zod';
import {
  CreateProjectInputSchema,
  GithubProjectLinkSchema,
  UpdateProjectInputSchema,
  type Project,
  type UpdateProjectInput,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { projects } from '../db/schema';
import { BoardService } from '../board/board.service';
import { GithubService } from '../github/github.service';
import { MachinesService } from '../machines/machines.service';

/** HIVE-245: the asking rule the connector tool description carries (a test checks the text). */
export const CREATE_PROJECT_ASK_RULE =
  'Bei „leg ein Projekt an“ NICHT sofort anlegen, sondern zuerst den Nutzer fragen: Gibt es das Repository schon oder soll es angelegt werden? Öffentlich oder privat? Welcher Ordner auf dem Rechner? Welcher Basis-Branch? Wie viele Agenten und welches Budget? Hilfsdaten liefert project_setup_info. Ein Repository bei GitHub wird nur nach ausdrücklicher Bestätigung des Nutzers angelegt (dieses Werkzeug legt keines an).';

export interface ProjectFields {
  name?: string;
  description?: string;
  baseBranch?: string;
  githubAccountId?: string | null;
  githubRepo?: string | null;
  machine?: string | null;
  repoPath?: string | null;
  runLocation?: 'machine' | 'server';
  paused?: boolean;
  maxParallelAgents?: number;
}

const norm = (p: string) => p.trim().replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();

/** Same rules as the UI: the shared zod schemas; their messages become a 400. */
function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

/** HIVE-245: create and change projects through the connector (name, key, doc, GitHub, machine, folder, location, pause). */
@Injectable()
export class ConnectorProjectsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly board: BoardService,
    private readonly github: GithubService,
    private readonly machines: MachinesService,
  ) {}

  /** Helper data for the questions before creating: repo in the account, online machines, folders in use per machine. */
  async setupInfo(a: { githubAccountId?: string; githubRepo?: string }) {
    const list = (await this.machines.list()).filter((m) => !m.revokedAt);
    const used = await this.db
      .select({ machineId: projects.machineId, repoPath: projects.repoPath, key: projects.key })
      .from(projects)
      .where(and(isNotNull(projects.machineId), isNotNull(projects.repoPath)));
    return {
      repo:
        a.githubAccountId && a.githubRepo
          ? { fullName: a.githubRepo, ...(await this.github.repoLookup(a.githubAccountId, parse(GithubProjectLinkSchema.shape.githubRepo, a.githubRepo)!)) }
          : null,
      machines: list
        .filter((m) => m.online)
        .map((m) => ({
          name: m.name,
          usedFolders: used.filter((u) => u.machineId === m.id).map((u) => ({ path: u.repoPath, project: u.key })),
        })),
    };
  }

  async create(a: ProjectFields & { name: string; key: string }): Promise<Project> {
    const machineId = a.machine ? await this.machineId(a.machine) : null;
    const base = parse(CreateProjectInputSchema, {
      name: a.name,
      key: a.key,
      machineId,
      repoPath: a.repoPath ?? null,
      maxParallelAgents: a.maxParallelAgents,
    });
    const extra = this.extra(a);
    if (base.repoPath && machineId) await this.freeFolder(machineId, base.repoPath, null);
    const link = await this.link(null, a);
    const created = await this.board.createProject(base);
    let result = created;
    if (Object.keys(extra).length > 0) result = await this.board.updateProject(created.key, extra);
    if (link) await this.github.setProjectLink(created.key, link);
    return (await this.board.listProjects()).find((p) => p.id === result.id) ?? result;
  }

  async update(key: string, a: ProjectFields): Promise<Project> {
    const p = await this.board.projectByKey(key);
    const machineId = a.machine === undefined ? undefined : a.machine === null ? null : await this.machineId(a.machine);
    const raw = {
      ...this.extra(a),
      ...(a.name !== undefined ? { name: a.name } : {}),
      ...(a.maxParallelAgents !== undefined ? { maxParallelAgents: a.maxParallelAgents } : {}),
      ...(machineId !== undefined ? { machineId } : {}),
      ...(a.repoPath !== undefined ? { repoPath: a.repoPath } : {}),
    };
    const link = await this.link(p, a);
    const input = (Object.keys(raw).length === 0 && link ? {} : parse(UpdateProjectInputSchema, raw)) as UpdateProjectInput;
    const path = input.repoPath === undefined ? p.repoPath : input.repoPath;
    const mid = input.machineId === undefined ? p.machineId : input.machineId;
    if ((input.repoPath !== undefined || input.machineId !== undefined) && path && mid) await this.freeFolder(mid, path, p.id);
    let result: Project | undefined;
    if (Object.keys(input).length > 0) result = await this.board.updateProject(p.key, input);
    if (link) await this.github.setProjectLink(p.key, link);
    else if (!result) throw new BadRequestException('Nichts zu ändern');
    return (await this.board.listProjects()).find((x) => x.id === p.id)!;
  }

  /** paused, run location and description (= project document) as UpdateProjectInput fields */
  private extra(a: ProjectFields): Record<string, unknown> {
    return {
      ...(a.description !== undefined ? { projectDoc: a.description } : {}),
      ...(a.runLocation !== undefined ? { runLocation: a.runLocation } : {}),
      ...(a.paused !== undefined ? { paused: a.paused } : {}),
    };
  }

  /** account + repo + base branch together; the repo must exist in the account (checked before anything is written) */
  private async link(current: { githubAccountId: string | null; githubRepo: string | null; githubBaseBranch: string | null } | null, a: ProjectFields) {
    if (a.githubAccountId === undefined && a.githubRepo === undefined && a.baseBranch === undefined) return null;
    const merged = parse(GithubProjectLinkSchema, {
      githubAccountId: a.githubAccountId === undefined ? (current?.githubAccountId ?? null) : a.githubAccountId,
      githubRepo: a.githubRepo === undefined ? (current?.githubRepo ?? null) : a.githubRepo,
      githubBaseBranch: a.baseBranch === undefined ? (current?.githubBaseBranch ?? null) : a.baseBranch,
    });
    if (merged.githubRepo && !merged.githubAccountId) throw new BadRequestException('Gib Konto und Repository zusammen an');
    if (merged.githubAccountId && !merged.githubRepo) throw new BadRequestException('Gib Konto und Repository zusammen an');
    if (merged.githubAccountId && merged.githubRepo) {
      const found = await this.github.repoLookup(merged.githubAccountId, merged.githubRepo);
      if (!found.exists) throw new BadRequestException('Dieses Repository gibt es im GitHub-Konto nicht. Lege es zuerst an, nach Rückfrage beim Nutzer');
      merged.githubBaseBranch ??= found.defaultBranch;
    }
    return merged;
  }

  private async machineId(name: string): Promise<string> {
    const m = (await this.machines.list()).find((x) => x.name.toLowerCase() === name.trim().toLowerCase() && !x.revokedAt);
    if (!m) throw new NotFoundException(`Rechner „${name}“ gibt es nicht`);
    return m.id;
  }

  private async freeFolder(machineId: string, path: string, ownId: string | null): Promise<void> {
    const rows = await this.db
      .select({ id: projects.id, key: projects.key, repoPath: projects.repoPath })
      .from(projects)
      .where(eq(projects.machineId, machineId));
    const clash = rows.find((r) => r.id !== ownId && r.repoPath && norm(r.repoPath) === norm(path));
    if (clash) throw new ConflictException(`Der Ordner ${path} ist auf diesem Rechner schon von ${clash.key} belegt`);
  }
}
