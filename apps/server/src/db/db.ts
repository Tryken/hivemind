import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export const DB = Symbol('DB');

/** src/db → ../../drizzle; bundled dist/main.js → ../drizzle; Docker sets MIGRATIONS_FOLDER. */
export const MIGRATIONS_FOLDER =
  process.env.MIGRATIONS_FOLDER ??
  [resolve(__dirname, '../../drizzle'), resolve(__dirname, '../drizzle')].find(existsSync)!;
