/**
 * Perf-Seed: legt das Projekt PERF mit 2.000 Tickets und 500 Kommentaren an (idempotent).
 * Start: pnpm perf:seed (PERF_SEED_CONFIRM=1, DATABASE_URL auf lokale Dev/Test-DB).
 */
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { eq } from 'drizzle-orm';
import { DEFAULT_COLUMNS } from '@ab/shared';
import * as schema from '../../src/db/schema';
import { MIGRATIONS_FOLDER } from '../../src/db/db';
import { checkSeedTarget } from './guard';
import { COMMENT_COUNT, PERF_KEY, TICKET_COUNT, generate } from './data';

const CHUNK = 500;

async function main(): Promise<void> {
  const problem = checkSeedTarget(process.env.DATABASE_URL, process.env.PERF_SEED_CONFIRM);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const db = drizzle(pool, { schema });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    await db.transaction(async (tx) => {
      // Tickets referenzieren Spalten ohne Kaskade: zuerst Tickets, dann das Projekt (Spalten per Kaskade).
      const old = await tx.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.key, PERF_KEY));
      for (const p of old) {
        await tx.delete(schema.tickets).where(eq(schema.tickets.projectId, p.id));
        await tx.delete(schema.projects).where(eq(schema.projects.id, p.id));
      }
      const [project] = await tx
        .insert(schema.projects)
        .values({ key: PERF_KEY, name: 'Perf Board', ticketCounter: TICKET_COUNT })
        .returning();
      const cols = await tx
        .insert(schema.boardColumns)
        .values(
          DEFAULT_COLUMNS.map((c, i) => ({ projectId: project!.id, name: c.name, triggerRole: c.triggerRole, position: i })),
        )
        .returning();
      cols.sort((a, b) => a.position - b.position);
      const { tickets, comments } = generate(cols.length);
      const idByNumber = new Map<number, string>();
      for (let i = 0; i < tickets.length; i += CHUNK) {
        const rows = await tx
          .insert(schema.tickets)
          .values(
            tickets.slice(i, i + CHUNK).map((t) => ({
              projectId: project!.id,
              number: t.number,
              columnId: cols[t.columnIndex]!.id,
              position: t.position,
              title: t.title,
              description: t.description,
              priority: t.priority,
              storyPoints: t.storyPoints,
              createdAt: t.createdAt,
              updatedAt: t.createdAt,
            })),
          )
          .returning({ id: schema.tickets.id, number: schema.tickets.number });
        for (const r of rows) idByNumber.set(r.number, r.id);
      }
      await tx.insert(schema.comments).values(
        comments.map((c) => ({
          ticketId: idByNumber.get(c.ticketIndex + 1)!,
          authorRole: 'human' as const,
          authorName: 'Perf',
          body: c.body,
          createdAt: c.createdAt,
        })),
      );
    });
    console.log(`Perf-Projekt ${PERF_KEY} angelegt: ${TICKET_COUNT} Tickets, ${COMMENT_COUNT} Kommentare.`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error('Seed fehlgeschlagen:', e instanceof Error ? e.message.split('\n')[0] : 'unbekannter Fehler');
  process.exit(1);
});
