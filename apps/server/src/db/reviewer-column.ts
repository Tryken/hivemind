import { sql } from 'drizzle-orm';
import type { Db } from './db';

/**
 * HIVE-28: the "Review" column (before "Bereit zum Testen") for existing boards. The `reviewer` enum value comes
 * from migration 0010; this data step cannot live in a migration too, because drizzle runs all pending migrations
 * in one transaction and Postgres does not allow using a freshly added enum value in the transaction that added it.
 * Idempotent, runs right after the migrations on every start.
 */
export async function applyReviewerColumn(db: Db): Promise<void> {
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
