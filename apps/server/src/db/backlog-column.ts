import { sql } from 'drizzle-orm';
import type { Db } from './db';

/**
 * HIVE-131: every existing project gets a "Backlog" column (kind 'backlog') left of all others.
 * Idempotent, runs right after the migrations on every start.
 */
export async function applyBacklogColumn(db: Db): Promise<void> {
  await db.execute(sql`
    UPDATE "board_columns" c SET "position" = c."position" + 1
    WHERE EXISTS (SELECT 1 FROM "projects" p WHERE p."id" = c."project_id")
      AND NOT EXISTS (SELECT 1 FROM "board_columns" b WHERE b."project_id" = c."project_id" AND b."kind" = 'backlog')`);
  await db.execute(sql`
    INSERT INTO "board_columns" ("project_id", "name", "position", "kind")
    SELECT p."id", 'Backlog', 0, 'backlog' FROM "projects" p
    WHERE NOT EXISTS (SELECT 1 FROM "board_columns" b WHERE b."project_id" = p."id" AND b."kind" = 'backlog')`);
}
