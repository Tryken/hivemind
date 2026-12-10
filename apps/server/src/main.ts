import { loadConfig } from './config';
import { connectPostgres } from './db/postgres';
import { createApp } from './app';

async function main() {
  const config = loadConfig();
  const db = await connectPostgres(config.databaseUrl!);
  const app = await createApp(config, db);
  await app.listen(config.port, '0.0.0.0');
  console.log(`Hivemind server ${config.version} on :${config.port}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
