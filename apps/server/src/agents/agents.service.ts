import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import {
  LOCAL_ONLY_BUILTIN_ROLES,
  type AgentColumnPrompt,
  type AgentColumn,
  type AgentPromptVersion,
  type CreateLibraryAgentInput,
  type LibraryAgent,
  type ProjectAgent,
  type UpdateLibraryAgentInput,
} from '@ab/shared';
import { DB, type Db } from '../db/db';
import { agentPromptVersions, agents, boardColumns, projectAgentColumnPrompts, projectAgents, projects } from '../db/schema';

type AgentRow = typeof agents.$inferSelect;

/** HIVE-207: server-wide agent library. Projects only link to an agent, so a change applies to all of them at once. */
@Injectable()
export class AgentsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private toDto(row: AgentRow, projectCount: number): LibraryAgent {
    return {
      id: row.id,
      name: row.name,
      builtinRole: row.builtinRole,
      basePrompt: row.basePrompt,
      modelRule: row.modelRule,
      permissions: row.permissions,
      runLocation: row.runLocation === 'server' ? 'server' : 'local',
      slotReserve: row.slotReserve,
      slotMax: row.slotMax,
      projectCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async linkCount(agentId: string): Promise<number> {
    const [r] = await this.db.select({ n: count() }).from(projectAgents).where(eq(projectAgents.agentId, agentId));
    return Number(r?.n ?? 0);
  }

  private async row(id: string): Promise<AgentRow> {
    const [r] = await this.db.select().from(agents).where(eq(agents.id, id));
    if (!r) throw new NotFoundException('Agent nicht gefunden');
    return r;
  }

  private async dto(row: AgentRow): Promise<LibraryAgent> {
    return this.toDto(row, await this.linkCount(row.id));
  }

  /** Server runs are only possible for agents that need no repo checkout: custom agents and the consultant. */
  private checkRunLocation(builtinRole: string | null, location: string): void {
    if (location === 'server' && builtinRole && (LOCAL_ONLY_BUILTIN_ROLES as readonly string[]).includes(builtinRole))
      throw new UnprocessableEntityException('Dieser Agent arbeitet im Repo und läuft nur auf dem Rechner');
  }

  private checkSlots(reserve: number, max: number | null): void {
    if (max !== null && reserve > max) throw new UnprocessableEntityException('Reservierte Plätze dürfen das Maximum nicht übersteigen');
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const [same] = await this.db.select({ id: agents.id }).from(agents).where(eq(agents.name, name));
    if (same && same.id !== exceptId) throw new ConflictException('Ein Agent mit diesem Namen existiert schon');
  }

  private async nextVersion(agentId: string): Promise<number> {
    const [last] = await this.db
      .select({ v: agentPromptVersions.version })
      .from(agentPromptVersions)
      .where(eq(agentPromptVersions.agentId, agentId))
      .orderBy(desc(agentPromptVersions.version))
      .limit(1);
    return (last?.v ?? 0) + 1;
  }

  async list(): Promise<LibraryAgent[]> {
    const rows = await this.db.select().from(agents).orderBy(asc(agents.name));
    const counts = await this.db.select({ id: projectAgents.agentId, n: count() }).from(projectAgents).groupBy(projectAgents.agentId);
    const byAgent = new Map(counts.map((c) => [c.id, Number(c.n)]));
    return rows.map((r) => this.toDto(r, byAgent.get(r.id) ?? 0));
  }

  async get(id: string): Promise<LibraryAgent> {
    return this.dto(await this.row(id));
  }

  async create(input: CreateLibraryAgentInput): Promise<LibraryAgent> {
    this.checkRunLocation(null, input.runLocation);
    this.checkSlots(input.slotReserve, input.slotMax);
    await this.assertNameFree(input.name);
    const [row] = await this.db.insert(agents).values(input).returning();
    await this.db.insert(agentPromptVersions).values({ agentId: row!.id, version: 1, prompt: row!.basePrompt });
    return this.toDto(row!, 0);
  }

  /** A changed base prompt is stored as a new version. */
  async update(id: string, input: UpdateLibraryAgentInput): Promise<LibraryAgent> {
    const cur = await this.row(id);
    if (input.name !== undefined) await this.assertNameFree(input.name, id);
    this.checkRunLocation(cur.builtinRole, input.runLocation ?? cur.runLocation);
    this.checkSlots(input.slotReserve ?? cur.slotReserve, input.slotMax === undefined ? cur.slotMax : input.slotMax);
    const [row] = await this.db
      .update(agents)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(agents.id, id))
      .returning();
    if (input.basePrompt !== undefined && input.basePrompt !== cur.basePrompt)
      await this.db.insert(agentPromptVersions).values({ agentId: id, version: await this.nextVersion(id), prompt: input.basePrompt });
    return this.dto(row!);
  }

  /** A copy gets a new id, its own prompt history and no project links. */
  async duplicate(id: string): Promise<LibraryAgent> {
    const src = await this.row(id);
    let name = `${src.name} (Kopie)`;
    for (let i = 2; (await this.db.select({ id: agents.id }).from(agents).where(eq(agents.name, name))).length; i++)
      name = `${src.name} (Kopie ${i})`;
    const [row] = await this.db
      .insert(agents)
      .values({
        name,
        basePrompt: src.basePrompt,
        modelRule: src.modelRule,
        permissions: src.permissions,
        runLocation: src.runLocation,
        slotReserve: src.slotReserve,
        slotMax: src.slotMax,
      })
      .returning();
    await this.db.insert(agentPromptVersions).values({ agentId: row!.id, version: 1, prompt: row!.basePrompt });
    return this.toDto(row!, 0);
  }

  /** Only agents without project links and without a built-in role can go. */
  async remove(id: string): Promise<void> {
    const cur = await this.row(id);
    if (cur.builtinRole) throw new ConflictException('Standard-Agenten lassen sich nicht löschen');
    if ((await this.linkCount(id)) > 0) throw new ConflictException('Der Agent ist noch mit Projekten verknüpft');
    await this.db.delete(agents).where(eq(agents.id, id));
  }

  async versions(id: string): Promise<AgentPromptVersion[]> {
    await this.row(id);
    const rows = await this.db
      .select()
      .from(agentPromptVersions)
      .where(eq(agentPromptVersions.agentId, id))
      .orderBy(desc(agentPromptVersions.version));
    return rows.map((r) => ({ id: r.id, version: r.version, prompt: r.prompt, createdAt: r.createdAt.toISOString() }));
  }

  /** Restores the prompt of an earlier version; the restore itself is recorded as a new version (history stays complete). */
  async resetPrompt(id: string, version: number): Promise<LibraryAgent> {
    const cur = await this.row(id);
    const [v] = await this.db
      .select()
      .from(agentPromptVersions)
      .where(and(eq(agentPromptVersions.agentId, id), eq(agentPromptVersions.version, version)));
    if (!v) throw new NotFoundException('Version nicht gefunden');
    if (v.prompt === cur.basePrompt) return this.dto(cur);
    const [row] = await this.db.update(agents).set({ basePrompt: v.prompt, updatedAt: new Date() }).where(eq(agents.id, id)).returning();
    await this.db.insert(agentPromptVersions).values({ agentId: id, version: await this.nextVersion(id), prompt: v.prompt });
    return this.dto(row!);
  }

  // ---------- project links ----------
  private async projectId(key: string): Promise<string> {
    const [p] = await this.db.select({ id: projects.id }).from(projects).where(eq(projects.key, key.toUpperCase()));
    if (!p) throw new NotFoundException('Projekt nicht gefunden');
    return p.id;
  }

  async projectAgents(key: string): Promise<ProjectAgent[]> {
    const projectId = await this.projectId(key);
    const links = await this.db.select().from(projectAgents).where(eq(projectAgents.projectId, projectId));
    const all = new Map((await this.list()).map((a) => [a.id, a]));
    const prompts = links.length
      ? await this.db.select().from(projectAgentColumnPrompts).where(inArray(projectAgentColumnPrompts.projectAgentId, links.map((l) => l.id)))
      : [];
    return links
      .flatMap((l) => {
        const agent = all.get(l.agentId);
        const columns = prompts.filter((p) => p.projectAgentId === l.id).map((p) => ({ columnId: p.columnId, prompt: p.prompt }));
        return agent ? [{ linkId: l.id, enabled: l.enabled, agent, columns }] : [];
      })
      .sort((a, b) => a.agent.name.localeCompare(b.agent.name));
  }

  /** HIVE-214: replaces the columns of an agent in a project (with their prompts) in one go. */
  async setColumns(key: string, agentId: string, columns: AgentColumn[]): Promise<ProjectAgent> {
    const projectId = await this.projectId(key);
    const [link] = await this.db
      .select()
      .from(projectAgents)
      .where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.agentId, agentId)));
    if (!link) throw new NotFoundException('Der Agent ist mit diesem Projekt nicht verknüpft');
    const own = new Set(
      (await this.db.select({ id: boardColumns.id }).from(boardColumns).where(eq(boardColumns.projectId, projectId))).map((c) => c.id),
    );
    if (columns.some((c) => !own.has(c.columnId))) throw new UnprocessableEntityException('Unbekannte Spalte');
    await this.db.delete(projectAgentColumnPrompts).where(eq(projectAgentColumnPrompts.projectAgentId, link.id));
    if (columns.length)
      await this.db.insert(projectAgentColumnPrompts).values(columns.map((c) => ({ projectAgentId: link.id, columnId: c.columnId, prompt: c.prompt })));
    const found = (await this.projectAgents(key)).find((p) => p.linkId === link.id);
    return found!;
  }

  /** Links an agent to a project (or switches it on/off); the column prompts start empty for the trigger columns. */
  async link(key: string, agentId: string, enabled: boolean): Promise<ProjectAgent> {
    const projectId = await this.projectId(key);
    const agent = await this.row(agentId);
    const [existing] = await this.db
      .select()
      .from(projectAgents)
      .where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.agentId, agentId)));
    let link = existing;
    if (existing) {
      [link] = await this.db.update(projectAgents).set({ enabled }).where(eq(projectAgents.id, existing.id)).returning();
    } else {
      [link] = await this.db.insert(projectAgents).values({ projectId, agentId, enabled }).returning();
      if (agent.builtinRole) {
        const cols = await this.db.select().from(boardColumns).where(eq(boardColumns.projectId, projectId));
        const rows = cols.filter((c) => c.triggerRole === agent.builtinRole).map((c) => ({ projectAgentId: link!.id, columnId: c.id }));
        if (rows.length) await this.db.insert(projectAgentColumnPrompts).values(rows).onConflictDoNothing();
      }
    }
    const columns = (await this.db.select().from(projectAgentColumnPrompts).where(eq(projectAgentColumnPrompts.projectAgentId, link!.id))).map(
      (p) => ({ columnId: p.columnId, prompt: p.prompt }),
    );
    return { linkId: link!.id, enabled: link!.enabled, agent: await this.dto(agent), columns };
  }

  /** HIVE-213: column prompts of an agent across all projects it is linked to. */
  async columnPrompts(agentId: string): Promise<AgentColumnPrompt[]> {
    await this.row(agentId);
    const rows = await this.db
      .select({
        columnId: boardColumns.id,
        columnName: boardColumns.name,
        position: boardColumns.position,
        projectKey: projects.key,
        prompt: projectAgentColumnPrompts.prompt,
      })
      .from(projectAgentColumnPrompts)
      .innerJoin(projectAgents, eq(projectAgents.id, projectAgentColumnPrompts.projectAgentId))
      .innerJoin(boardColumns, eq(boardColumns.id, projectAgentColumnPrompts.columnId))
      .innerJoin(projects, eq(projects.id, projectAgents.projectId))
      .where(eq(projectAgents.agentId, agentId))
      .orderBy(asc(projects.key), asc(boardColumns.position));
    return rows.map(({ position: _p, ...r }) => r);
  }

  async setColumnPrompt(agentId: string, columnId: string, prompt: string): Promise<AgentColumnPrompt> {
    const links = await this.db.select({ id: projectAgents.id }).from(projectAgents).where(eq(projectAgents.agentId, agentId));
    const [col] = await this.db.select().from(boardColumns).where(eq(boardColumns.id, columnId));
    const link = col ? await this.db.select().from(projectAgents).where(and(eq(projectAgents.agentId, agentId), eq(projectAgents.projectId, col.projectId))) : [];
    if (!col || !link[0] || !links.length) throw new NotFoundException('Spalte nicht gefunden');
    await this.db
      .insert(projectAgentColumnPrompts)
      .values({ projectAgentId: link[0].id, columnId, prompt })
      .onConflictDoUpdate({ target: [projectAgentColumnPrompts.projectAgentId, projectAgentColumnPrompts.columnId], set: { prompt } });
    const hit = (await this.columnPrompts(agentId)).find((c) => c.columnId === columnId);
    return hit!;
  }

  async unlink(key: string, agentId: string): Promise<void> {
    const projectId = await this.projectId(key);
    const res = await this.db
      .delete(projectAgents)
      .where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.agentId, agentId)))
      .returning({ id: projectAgents.id });
    if (!res.length) throw new NotFoundException('Der Agent ist mit diesem Projekt nicht verknüpft');
  }
}
