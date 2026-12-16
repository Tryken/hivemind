import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from './test-db';
import { applyAgentLibrary, ORCHESTRATOR_SETTING_KEY } from './agent-library';
import { agentPromptVersions, agents, appSettings, boardColumns, projectAgentColumnPrompts, projectAgents, projects } from './schema';

describe('applyAgentLibrary', () => {
  it('creates the four default agents with prompt version 1 and the orchestrator setting', async () => {
    const db = await createTestDb();
    await applyAgentLibrary(db);
    const list = await db.select().from(agents);
    expect(list.map((a) => a.name).sort()).toEqual(['Consultant', 'Designer', 'Entwickler', 'Reviewer']);
    expect(list.every((a) => a.basePrompt.length > 0)).toBe(true);
    expect(await db.select().from(agentPromptVersions)).toHaveLength(4);
    const [s] = await db.select().from(appSettings).where(eq(appSettings.key, ORCHESTRATOR_SETTING_KEY));
    expect(s).toBeDefined();
  });

  it('moves project prompts to column prompts and is idempotent', async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(projects)
      .values({ key: 'MIG', name: 'Mig', agentConfig: { developer: { prompt: 'Nutze pnpm' } } })
      .returning();
    await db.insert(boardColumns).values({ projectId: p!.id, name: 'In Arbeit', position: 1, triggerRole: 'developer' });
    await applyAgentLibrary(db);
    await applyAgentLibrary(db);
    expect(await db.select().from(agents)).toHaveLength(4);
    expect(await db.select().from(projectAgents)).toHaveLength(4);
    const prompts = await db.select().from(projectAgentColumnPrompts);
    expect(prompts.map((r) => r.prompt)).toEqual(['Nutze pnpm']);
  });
});
