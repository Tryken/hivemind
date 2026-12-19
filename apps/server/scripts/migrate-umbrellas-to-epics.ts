import { connectPostgres } from '../src/db/postgres';
import { migrateUmbrellasToEpics } from '../src/board/epic-migration';

/** HIVE-188: pnpm --filter @ab/server db:migrate-epics [PROJEKT] – needs DATABASE_URL; safe to run repeatedly. */
const project = process.argv[2] ?? 'HIVE';
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL fehlt');
  process.exit(1);
}

(async () => {
  const db = await connectPostgres(url);
  const done = await migrateUmbrellasToEpics(db, project);
  for (const d of done) console.log(`${project}-${d.umbrella} → Epic "${d.epic}": ${d.total} Untertickets, ${d.assigned} neu zugeordnet`);
  console.log(done.length ? 'Fertig.' : 'Keine Umbrella-Tickets gefunden.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
