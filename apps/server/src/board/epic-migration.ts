import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/db';
import { epics, projects, tickets } from '../db/schema';

/** HIVE-188: umbrella tickets that become epics (their sub-tickets, e.g. 158a–158e, are found via `parentId`). */
export const UMBRELLA_NUMBERS = [158, 164] as const;

export type EpicMigrationEntry = { umbrella: number; epic: string; assigned: number; total: number };

/**
 * Idempotent: creates one epic per umbrella ticket (named after its title, reused if it exists) and assigns all
 * sub-tickets (`parent_id` = umbrella). The umbrella ticket itself is left untouched and gets no epic.
 */
export async function migrateUmbrellasToEpics(
  db: Db,
  projectKey: string,
  numbers: readonly number[] = UMBRELLA_NUMBERS,
): Promise<EpicMigrationEntry[]> {
  const [project] = await db.select().from(projects).where(eq(projects.key, projectKey));
  if (!project) throw new Error(`Projekt ${projectKey} nicht gefunden`);
  const out: EpicMigrationEntry[] = [];
  for (const number of numbers) {
    const [umbrella] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.projectId, project.id), eq(tickets.number, number)));
    if (!umbrella) continue;
    const name = `${projectKey}-${number}: ${umbrella.title}`.slice(0, 80);
    const existing = (await db.select().from(epics).where(eq(epics.projectId, project.id))).find(
      (e) => e.name.toLowerCase() === name.toLowerCase(),
    );
    const epic =
      existing ?? (await db.insert(epics).values({ projectId: project.id, name }).returning())[0]!;
    const children = await db.select().from(tickets).where(eq(tickets.parentId, umbrella.id));
    let assigned = 0;
    for (const c of children) {
      if (c.epicId === epic.id) continue;
      await db.update(tickets).set({ epicId: epic.id, updatedAt: new Date() }).where(eq(tickets.id, c.id));
      assigned++;
    }
    out.push({ umbrella: number, epic: epic.name, assigned, total: children.length });
  }
  return out;
}
