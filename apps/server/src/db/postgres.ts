import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import * as schema from './schema';
import { MIGRATIONS_FOLDER, type Db } from './db';
import { applyReviewerColumn } from './reviewer-column';
import { applyDesignColumns } from './design-columns';
import { applyAgentLibrary } from './agent-library';
import { applyBacklogColumn } from './backlog-column';

/** Production database: node-postgres pool, migrations applied on start (F-51). */
export async function connectPostgres(url: string): Promise<Db> {
  const pool = new Pool({ connectionString: url, max: 10 });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await applyReviewerColumn(db as unknown as Db);
  await applyDesignColumns(db as unknown as Db);
  await applyBacklogColumn(db as unknown as Db);
  await applyAgentLibrary(db as unknown as Db);
  return db as unknown as Db;
}
