import { execFileSync } from 'node:child_process';
import { connectPostgres } from '../src/db/postgres';
import { ReleasesService } from '../src/github/releases.service';
import { tagGroups } from '../src/github/release-git';

/** HIVE-231: pnpm --filter @ab/server db:backfill-releases [PROJEKT] – needs DATABASE_URL, runs in the repository checkout. */
const project = process.argv[2] ?? 'HIVE';
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL fehlt');
  process.exit(1);
}

(async () => {
  const db = await connectPostgres(url);
  const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' });
  const svc = new ReleasesService(db, {} as never, null as never);
  const done = await svc.backfill(project, tagGroups(git, project));
  for (const d of done) console.log(`${d.tag}: ${d.added} Tickets (unvollständig)`);
  console.log(done.length ? 'Fertig.' : 'Nichts nachzutragen.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
