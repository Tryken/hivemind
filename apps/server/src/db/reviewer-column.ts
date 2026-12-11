import { sql } from 'drizzle-orm';
import type { Db } from './db';

/**
 * HIVE-28: adds the `reviewer` role and the "Review" column (before "Bereit zum Testen") to existing databases.
 * Idempotent, runs after the drizzle migrations on every start (the enum value cannot be added inside a migration
 * transaction and used in the same one).
 */
export async function applyReviewerColumn(db: Db): Promise<void> {
  await db.execute(sql`ALTER TYPE "agent_role" ADD VALUE IF NOT EXISTS 'reviewer'`);
  await db.execute(sql`
    UPDATE "board_columns" c SET "position" = c."position" + 1
    FROM "board_columns" b
    WHERE b."project_id" = c."project_id" AND b."name" = 'Bereit zum Testen' AND c."position" >= b."position"
      AND NOT EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = c."project_id" AND r."name" = 'Review')`);
  await db.execute(sql`
    INSERT INTO "board_columns" ("project_id", "name", "position", "trigger_role")
    SELECT b."project_id", 'Review', b."position" - 1, 'reviewer'
    FROM "board_columns" b
    WHERE b."name" = 'Bereit zum Testen'
      AND NOT EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = b."project_id" AND r."name" = 'Review')`);
}
