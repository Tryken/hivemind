import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS_FOLDER } from './db';

/** HIVE-22: migration 0012 merges "Rückfrage" and "Freigabe" into one column and tags waiting tickets. */
describe('migration 0012 (shared wait column, tags)', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const run = async (db: PGlite, tag: string) => {
    const sql = readFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8');
    for (const part of sql.split('--> statement-breakpoint')) if (part.trim()) await db.exec(part);
  };

  it('renames, moves Freigabe tickets, closes the gap and tags waiting tickets', async () => {
    const db = new PGlite();
    const target = journal.entries.findIndex((e) => e.tag === '0012_ticket_tags');
    expect(target).toBeGreaterThan(0);
    for (const e of journal.entries.slice(0, target)) await run(db, e.tag);

    const ins = async (sql: string) => db.exec(sql);
    await ins(`INSERT INTO projects (id, key, name) VALUES
      ('00000000-0000-4000-8000-000000000001', 'AAA', 'Both'),
      ('00000000-0000-4000-8000-000000000002', 'BBB', 'Only Freigabe'),
      ('00000000-0000-4000-8000-000000000003', 'CCC', 'Only Rückfrage')`);
    const col = (id: number, p: number, name: string, pos: number) =>
      `('00000000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}', '00000000-0000-4000-8000-00000000000${p}', '${name}', ${pos})`;
    await ins(`INSERT INTO board_columns (id, project_id, name, position) VALUES
      ${col(1, 1, 'Neu', 0)}, ${col(2, 1, 'Rückfrage', 1)}, ${col(3, 1, 'Freigabe', 2)}, ${col(4, 1, 'Bereit', 3)},
      ${col(5, 2, 'Freigabe', 0)}, ${col(6, 2, 'Bereit', 1)},
      ${col(7, 3, 'Rückfrage', 0)}`);
    const tk = (id: number, p: number, c: number, n: number, pos: number) =>
      `('00000000-0000-4000-8000-0000000002${String(id).padStart(2, '0')}', '00000000-0000-4000-8000-00000000000${p}', '00000000-0000-4000-8000-0000000001${String(c).padStart(2, '0')}', ${n}, 'T${id}', ${pos})`;
    await ins(`INSERT INTO tickets (id, project_id, column_id, number, title, position) VALUES
      ${tk(1, 1, 2, 1, 0)}, ${tk(2, 1, 3, 2, 0)}, ${tk(3, 1, 3, 3, 1)}, ${tk(4, 1, 4, 4, 0)},
      ${tk(5, 2, 5, 1, 0)}, ${tk(6, 3, 7, 1, 0)}`);
    await ins(`INSERT INTO comments (id, ticket_id, author_role, author_name, body, question) VALUES
      ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'developer', 'E', 'Frage', '{"title":"x"}'::jsonb),
      ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000202', 'developer', 'E', 'Frage', '{"title":"x","permission":{}}'::jsonb)`);

    await run(db, '0012_ticket_tags');

    const cols = await db.query<{ p: string; name: string; position: number }>(
      `SELECT p.key AS p, c.name, c.position FROM board_columns c JOIN projects p ON p.id = c.project_id ORDER BY p.key, c.position`,
    );
    expect(cols.rows).toEqual([
      { p: 'AAA', name: 'Neu', position: 0 },
      { p: 'AAA', name: 'Rückfrage / Freigabe', position: 1 },
      { p: 'AAA', name: 'Bereit', position: 2 },
      { p: 'BBB', name: 'Rückfrage / Freigabe', position: 0 },
      { p: 'BBB', name: 'Bereit', position: 1 },
      { p: 'CCC', name: 'Rückfrage / Freigabe', position: 0 },
    ]);
    const rows = await db.query<{ title: string; col: string; position: number; system_tags: string[] }>(
      `SELECT t.title, c.name AS col, t.position, t.system_tags FROM tickets t JOIN board_columns c ON c.id = t.column_id ORDER BY t.title`,
    );
    expect(rows.rows.map((r) => [r.title, r.col, r.position])).toEqual([
      ['T1', 'Rückfrage / Freigabe', 0],
      ['T2', 'Rückfrage / Freigabe', 1],
      ['T3', 'Rückfrage / Freigabe', 2],
      ['T4', 'Bereit', 0],
      ['T5', 'Rückfrage / Freigabe', 0],
      ['T6', 'Rückfrage / Freigabe', 0],
    ]);
    expect(rows.rows.map((r) => r.system_tags)).toEqual([['Rückfrage'], ['Freigabe'], [], [], [], []]);
  });
});
