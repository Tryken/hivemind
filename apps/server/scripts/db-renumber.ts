import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { RenumberError, renumber } from './renumber';

const serverDir = join(__dirname, '..');
const base = process.argv[2] ?? process.env.BASE_BRANCH ?? 'dev';

try {
  execFileSync('git', ['fetch', 'origin', base], { cwd: serverDir, stdio: 'inherit' });
  const { renamed } = renumber({ serverDir, baseRef: `origin/${base}`, log: (l) => console.log(l) });
  if (renamed.length > 0) console.log('Fertig. Bitte pnpm verify ausführen und die Änderungen committen.');
} catch (e) {
  console.error(e instanceof RenumberError ? e.message : e);
  process.exit(1);
}
