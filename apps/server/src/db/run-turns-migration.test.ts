import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS_FOLDER } from './db';

/** HIVE-182: old agent_runs rows (before the turns column) stay readable with turns = 0. */
describe('migration run_turns', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const run = async (db: PGlite, tag: string) => {
    const sql = readFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8');
    for (const part of sql.split('--> statement-breakpoint')) if (part.trim()) await db.exec(part);
  };

  it('gives existing runs turns = 0 and keeps their token values', async () => {
    const db = new PGlite();
    const target = journal.entries.findIndex((e) => e.tag.endsWith('_run_turns'));
    expect(target).toBeGreaterThan(0);
    for (const e of journal.entries.slice(0, target)) await run(db, e.tag);

    await db.exec(`INSERT INTO projects (id, key, name) VALUES ('00000000-0000-4000-8000-000000000001', 'AAA', 'P')`);
    await db.exec(`INSERT INTO agent_runs (project_id, role, model, input_tokens, output_tokens, cache_tokens) VALUES
      ('00000000-0000-4000-8000-000000000001', 'developer', 'sonnet', 100, 20, 5000)`);

    await run(db, journal.entries[target]!.tag);

    const rows = await db.query<{ input_tokens: number; output_tokens: number; cache_tokens: number; turns: number }>(
      `SELECT input_tokens, output_tokens, cache_tokens, turns FROM agent_runs`,
    );
    expect(rows.rows).toEqual([{ input_tokens: 100, output_tokens: 20, cache_tokens: 5000, turns: 0 }]);
  });
});
