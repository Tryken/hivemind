import { eq } from 'drizzle-orm';
import { DEFAULT_AGENT_CONFIG, type RunnableRole } from '@ab/shared';
import { systemPromptTemplate } from '../runs/context';
import type { Db } from './db';
import { agentPromptVersions, agents, appSettings, boardColumns, projectAgentColumnPrompts, projectAgents, projects } from './schema';

/** HIVE-206: the four default agents; `role` is the old role key they migrate from. */
export const DEFAULT_AGENTS: { role: RunnableRole; name: string }[] = [
  { role: 'consultant', name: 'Consultant' },
  { role: 'designer', name: 'Designer' },
  { role: 'developer', name: 'Entwickler' },
  { role: 'reviewer', name: 'Reviewer' },
];

export const ORCHESTRATOR_SETTING_KEY = 'orchestrator';

/**
 * HIVE-206: moves the former role configuration into the agent library. Data step after the migrations
 * (the prompts live in code). Idempotent: existing agents, links and column prompts are kept untouched.
 */
export async function applyAgentLibrary(db: Db): Promise<void> {
  for (const { role, name } of DEFAULT_AGENTS) {
    const cfg = DEFAULT_AGENT_CONFIG[role];
    const [existing] = await db.select({ id: agents.id }).from(agents).where(eq(agents.builtinRole, role));
    if (existing) continue;
    const basePrompt = systemPromptTemplate(role);
    const [row] = await db
      .insert(agents)
      .values({
        name,
        builtinRole: role,
        basePrompt,
        modelRule: { model: cfg.model, modelTiers: cfg.modelTiers },
        permissions: {
          tools: cfg.tools,
          commands: cfg.commands,
          maxTurns: cfg.maxTurns,
          maxTokensPerTicket: cfg.maxTokensPerTicket,
        },
        runLocation: cfg.runLocation ?? 'local',
      })
      .returning({ id: agents.id });
    await db.insert(agentPromptVersions).values({ agentId: row!.id, version: 1, prompt: basePrompt });
  }

  const library = await db.select().from(agents);
  const byRole = new Map(library.map((a) => [a.builtinRole, a.id]));
  const allProjects = await db.select({ id: projects.id, agentConfig: projects.agentConfig }).from(projects);
  for (const p of allProjects) {
    const cfg = (p.agentConfig ?? {}) as Record<string, { prompt?: string; enabled?: boolean } | undefined>;
    const columns = await db.select().from(boardColumns).where(eq(boardColumns.projectId, p.id));
    for (const { role } of DEFAULT_AGENTS) {
      const agentId = byRole.get(role);
      if (!agentId) continue;
      const own = cfg[role];
      const [link] = await db
        .insert(projectAgents)
        .values({ projectId: p.id, agentId, enabled: own?.enabled !== false })
        .onConflictDoNothing()
        .returning({ id: projectAgents.id });
      if (!link) continue; // already migrated
      const rows = columns
        .filter((c) => c.triggerRole === role)
        .map((c) => ({ projectAgentId: link.id, columnId: c.id, prompt: own?.prompt ?? '' }));
      if (rows.length) await db.insert(projectAgentColumnPrompts).values(rows).onConflictDoNothing();
    }
  }

  const o = DEFAULT_AGENT_CONFIG.orchestrator;
  await db
    .insert(appSettings)
    .values({
      key: ORCHESTRATOR_SETTING_KEY,
      value: { enabled: true, model: o.model, prompt: o.prompt, maxTurns: o.maxTurns, runLocation: o.runLocation ?? 'server' },
    })
    .onConflictDoNothing();
}
