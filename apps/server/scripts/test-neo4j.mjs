// Starts a throwaway Neo4j 5 container (needs Docker) and runs the real-graph test against it (HIVE-20).
// The password is random per run and only passed through the environment, never printed.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const name = `hivemind-neo4j-test-${process.pid}`;
const password = randomBytes(12).toString('hex');
const port = process.env.NEO4J_TEST_PORT ?? '17474';
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });

const started = sh('docker', ['run', '-d', '--rm', '--name', name, '-p', `${port}:7474`, '-e', `NEO4J_AUTH=neo4j/${password}`, 'neo4j:5-community']);
if (started.status !== 0) {
  console.error('Docker konnte Neo4j nicht starten (läuft Docker?).');
  process.exit(1);
}

let code = 1;
try {
  const url = `http://localhost:${port}`;
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    try {
      ready = (await fetch(url)).ok;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (!ready) throw new Error('Neo4j wurde nicht rechtzeitig bereit');
  const res = sh('pnpm', ['exec', 'vitest', 'run', 'src/docs/docs-graph.neo4j.test.ts'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, NEO4J_TEST_URL: url, NEO4J_TEST_PASSWORD: password },
  });
  code = res.status ?? 1;
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  sh('docker', ['rm', '-f', name]);
}
process.exit(code);
