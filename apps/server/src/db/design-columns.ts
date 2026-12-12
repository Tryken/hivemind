import { sql } from 'drizzle-orm';
import type { Db } from './db';

/**
 * HIVE-34: "Design" (designer starts) and "Freigabe" (you approve) before "Bereit" for existing boards.
 * Like the reviewer column, this cannot live in the migration that adds the `designer` enum value.
 * Idempotent, runs right after the migrations on every start; boards without "Bereit" stay untouched.
 */
export async function applyDesignColumns(db: Db): Promise<void> {
  await db.execute(sql`
    UPDATE "board_columns" c SET "position" = c."position" + 2
    FROM "board_columns" b
    WHERE b."project_id" = c."project_id" AND b."name" = 'Bereit' AND c."position" >= b."position"
      AND NOT EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = c."project_id" AND r."name" = 'Design')`);
  await db.execute(sql`
    INSERT INTO "board_columns" ("project_id", "name", "position", "trigger_role")
    SELECT b."project_id", 'Design', b."position" - 2, 'designer'
    FROM "board_columns" b
    WHERE b."name" = 'Bereit'
      AND NOT EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = b."project_id" AND r."name" = 'Design')`);
  await db.execute(sql`
    INSERT INTO "board_columns" ("project_id", "name", "position")
    SELECT b."project_id", 'Freigabe', b."position" - 1
    FROM "board_columns" b
    WHERE b."name" = 'Bereit'
      AND EXISTS (SELECT 1 FROM "board_columns" d WHERE d."project_id" = b."project_id" AND d."name" = 'Design')
      AND NOT EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = b."project_id" AND r."name" = 'Freigabe')`);
}
