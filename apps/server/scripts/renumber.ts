import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * db:renumber (HIVE-225): setzt drizzle/ auf origin/<Basis> zurück, legt die eigenen Migrationen mit den
 * nächsten freien Nummern neu an (SQL byte-identisch) und erzeugt den Snapshot passend zum gemergten schema.ts.
 */

export interface GenerateResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}
export type GenerateRunner = (cwd: string, name: string) => GenerateResult;

export interface RenumberOptions {
  /** Verzeichnis mit drizzle.config.ts, src/db/schema.ts und drizzle/ (apps/server). */
  serverDir: string;
  /** Git-Ref der Basis, z. B. origin/dev. */
  baseRef: string;
  runGenerate?: GenerateRunner;
  log?: (line: string) => void;
}

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}
interface Journal {
  version: string;
  dialect: string;
  entries: JournalEntry[];
}

export class RenumberError extends Error {}

const TMP_NAME = 'renumber_tmp';
const PROMPT_RE = /created or renamed|rename|\(y\/n\)|Is .* (column|table|enum)/i;

export function hasConflictMarkers(text: string): boolean {
  return /^(<{7}|={7}|>{7})(\s|$)/m.test(text);
}

const pad = (n: number): string => String(n).padStart(4, '0');

function git(cwd: string, args: string[]): Buffer {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
}

export const defaultRunGenerate: GenerateRunner = (cwd, name) => {
  const bin = join(__dirname, '..', 'node_modules', 'drizzle-kit', 'bin.cjs');
  const r = spawnSync(process.execPath, [bin, 'generate', '--config', 'drizzle.config.ts', '--name', name], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    encoding: 'utf8',
  });
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  return { code: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`, timedOut };
};

function readDirFiles(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out.set(r, readFileSync(join(dir, r)));
    }
  };
  if (existsSync(dir)) walk('');
  return out;
}

function writeDirFiles(dir: string, files: Map<string, Buffer>): void {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, buf] of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), buf);
  }
}

export function renumber(opts: RenumberOptions): { renamed: string[] } {
  const log = opts.log ?? ((): void => undefined);
  const run = opts.runGenerate ?? defaultRunGenerate;
  const { serverDir, baseRef } = opts;
  const drizzleDir = join(serverDir, 'drizzle');
  const schemaPath = join(serverDir, 'src', 'db', 'schema.ts');

  if (hasConflictMarkers(readFileSync(schemaPath, 'utf8'))) {
    throw new RenumberError(
      'Abbruch: src/db/schema.ts enthält Konfliktmarker (<<<<<<<, =======, >>>>>>>). Erst den Merge auflösen, dann db:renumber erneut ausführen.',
    );
  }

  const backup = readDirFiles(drizzleDir);
  const ownJournalRaw = backup.get('meta/_journal.json');
  if (!ownJournalRaw) throw new RenumberError('Abbruch: drizzle/meta/_journal.json fehlt.');
  const ownJournal = JSON.parse(ownJournalRaw.toString('utf8')) as Journal;

  // Basisstand aus git lesen.
  const baseFiles = new Map<string, Buffer>();
  const names = git(serverDir, ['ls-tree', '-r', '--name-only', baseRef, '--', 'drizzle'])
    .toString('utf8')
    .split('\n')
    .filter(Boolean);
  for (const p of names) baseFiles.set(p.replace(/^drizzle\//, ''), git(serverDir, ['show', `${baseRef}:./${p}`]));
  const baseJournalRaw = baseFiles.get('meta/_journal.json');
  if (!baseJournalRaw) throw new RenumberError(`Abbruch: ${baseRef} enthält kein drizzle/meta/_journal.json.`);
  const baseJournal = JSON.parse(baseJournalRaw.toString('utf8')) as Journal;

  const baseTags = new Set(baseJournal.entries.map((e) => e.tag));
  const own = ownJournal.entries.filter((e) => !baseTags.has(e.tag));
  if (own.length === 0) {
    log('Keine eigenen Migrationen, nichts zu tun.');
    return { renamed: [] };
  }
  const ownSql = own.map((e) => {
    const sql = backup.get(`${e.tag}.sql`);
    if (!sql) throw new RenumberError(`Abbruch: drizzle/${e.tag}.sql fehlt.`);
    return { entry: e, sql, name: e.tag.replace(/^\d+_/, '') };
  });

  try {
    writeDirFiles(drizzleDir, baseFiles);
    const baseLast = baseJournal.entries[baseJournal.entries.length - 1];
    const baseLastSnapshotRaw = baseLast ? baseFiles.get(`meta/${pad(baseLast.idx)}_snapshot.json`) : undefined;

    // drizzle-kit erzeugt den Snapshot zum gemergten Schema (Diff Basis -> schema.ts).
    const res = run(serverDir, TMP_NAME);
    if (res.timedOut || PROMPT_RE.test(res.output)) {
      throw new RenumberError(
        `Abbruch: drizzle-kit stellt eine Rückfrage (z. B. Spalte umbenannt oder neu?). Das Skript fragt nie nach. Schema/Migration von Hand klären.\n${res.output}`,
      );
    }
    if (res.code !== 0) throw new RenumberError(`Abbruch: drizzle-kit generate ist fehlgeschlagen.\n${res.output}`);

    const afterGen = readDirFiles(drizzleDir);
    const genJournal = JSON.parse((afterGen.get('meta/_journal.json') as Buffer).toString('utf8')) as Journal;
    const genEntry = genJournal.entries.find((e) => e.tag.endsWith(`_${TMP_NAME}`));
    let snapshot: Buffer | undefined;
    if (genEntry) snapshot = afterGen.get(`meta/${pad(genEntry.idx)}_snapshot.json`);

    // Zurück auf Basis, dann eigene Migrationen anhängen.
    writeDirFiles(drizzleDir, baseFiles);
    const journal: Journal = { ...baseJournal, entries: [...baseJournal.entries] };
    let nextIdx = (baseLast?.idx ?? -1) + 1;
    let when = baseLast?.when ?? 0;
    const renamed: string[] = [];
    ownSql.forEach(({ entry, sql, name }, i) => {
      const tag = `${pad(nextIdx)}_${name}`;
      when = Math.max(when + 1, entry.when);
      journal.entries.push({ idx: nextIdx, version: entry.version, when, tag, breakpoints: entry.breakpoints });
      writeFileSync(join(drizzleDir, `${tag}.sql`), sql);
      if (i === ownSql.length - 1) {
        let snap = snapshot;
        if (!snap) {
          // Schema unverändert (z. B. reine Datenmigration): letzten Snapshot mit neuer Kette übernehmen.
          if (!baseLastSnapshotRaw) throw new RenumberError('Abbruch: kein Basis-Snapshot vorhanden.');
          const prev = JSON.parse(baseLastSnapshotRaw.toString('utf8')) as { id: string; prevId: string };
          snap = Buffer.from(`${JSON.stringify({ ...prev, id: randomUUID(), prevId: prev.id }, null, 2)}\n`);
        }
        writeFileSync(join(drizzleDir, 'meta', `${pad(nextIdx)}_snapshot.json`), snap);
      }
      renamed.push(`${entry.tag} -> ${tag}`);
      nextIdx++;
    });
    writeFileSync(join(drizzleDir, 'meta', '_journal.json'), `${JSON.stringify(journal, null, 2)}\n`);
    for (const r of renamed) log(`Umbenannt: ${r}`);
    return { renamed };
  } catch (e) {
    writeDirFiles(drizzleDir, backup);
    throw e;
  }
}
