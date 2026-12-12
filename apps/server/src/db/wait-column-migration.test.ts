import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS_FOLDER } from './db';

/** HIVE-22: the tags migration renames "Rückfrage" to the shared wait column and tags waiting tickets. */
describe('migration ticket_tags (shared wait column, tags)', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const run = async (db: PGlite, tag: string) => {
    const sql = readFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8');
    for (const part of sql.split('--> statement-breakpoint')) if (part.trim()) await db.exec(part);
  };

  it('renames Rückfrage, keeps the design column Freigabe and tags waiting tickets', async () => {
    const db = new PGlite();
    const target = journal.entries.findIndex((e) => e.tag.endsWith('_ticket_tags'));
    expect(target).toBeGreaterThan(0);
    for (const e of journal.entries.slice(0, target)) await run(db, e.tag);

    await db.exec(`INSERT INTO projects (id, key, name) VALUES
      ('00000000-0000-4000-8000-000000000001', 'AAA', 'Both')`);
    const col = (id: number, name: string, pos: number) =>
      `('00000000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}', '00000000-0000-4000-8000-000000000001', '${name}', ${pos})`;
    await db.exec(`INSERT INTO board_columns (id, project_id, name, position) VALUES
      ${col(1, 'Neu', 0)}, ${col(2, 'Rückfrage', 1)}, ${col(3, 'Freigabe', 2)}`);
    const tk = (id: number, c: number, pos: number) =>
      `('00000000-0000-4000-8000-0000000002${String(id).padStart(2, '0')}', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000001${String(c).padStart(2, '0')}', ${id}, 'T${id}', ${pos})`;
    await db.exec(`INSERT INTO tickets (id, project_id, column_id, number, title, position) VALUES
      ${tk(1, 2, 0)}, ${tk(2, 2, 1)}, ${tk(3, 3, 0)}`);
    await db.exec(`INSERT INTO comments (id, ticket_id, author_role, author_name, body, question) VALUES
      ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'developer', 'E', 'Frage', '{"title":"x"}'::jsonb),
      ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000202', 'developer', 'E', 'Frage', '{"title":"x","permission":{}}'::jsonb)`);

    await run(db, journal.entries[target]!.tag);

    const cols = await db.query<{ name: string; position: number }>(
      `SELECT name, position FROM board_columns ORDER BY position`,
    );
    expect(cols.rows).toEqual([
      { name: 'Neu', position: 0 },
      { name: 'Rückfrage / Freigabe', position: 1 },
      { name: 'Freigabe', position: 2 },
    ]);
    const rows = await db.query<{ title: string; col: string; system_tags: string[] }>(
      `SELECT t.title, c.name AS col, t.system_tags FROM tickets t JOIN board_columns c ON c.id = t.column_id ORDER BY t.title`,
    );
    expect(rows.rows.map((r) => [r.title, r.col])).toEqual([
      ['T1', 'Rückfrage / Freigabe'],
      ['T2', 'Rückfrage / Freigabe'],
      ['T3', 'Freigabe'],
    ]);
    expect(rows.rows.map((r) => r.system_tags)).toEqual([['Rückfrage'], ['Freigabe'], []]);
  });
});
