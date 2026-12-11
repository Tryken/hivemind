import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema';
import { MIGRATIONS_FOLDER, type Db } from './db';
import { applyReviewerColumn } from './reviewer-column';

/** In-process Postgres (PGlite) with the real migrations, for tests. */
export async function createTestDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await applyReviewerColumn(db as unknown as Db);
  return db as unknown as Db;
}
