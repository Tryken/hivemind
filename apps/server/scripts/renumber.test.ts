import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RenumberError, defaultRunGenerate, hasConflictMarkers, renumber } from './renumber';

// Muss unter apps/server liegen (drizzle-orm auflösen), aber nicht unter node_modules (Node strippt dort keine Typen).
const cacheDir = join(__dirname, '..', '.tmp-renumber');
const table = (n: string): string =>
  `export const ${n} = pgTable('${n}', { id: text('id').primaryKey(), v${n}: text('v${n}') });\n`;
const header = "import { pgTable, text } from 'drizzle-orm/pg-core';\n";
const config =
  "import { defineConfig } from 'drizzle-kit';\nexport default defineConfig({ dialect: 'postgresql', schema: './src/db/schema.ts', out: './drizzle' });\n";

let root: string;
const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
const schema = (...tables: string[]): void => {
  mkdirSync(join(root, 'src', 'db'), { recursive: true });
  writeFileSync(join(root, 'src', 'db', 'schema.ts'), header + tables.map(table).join(''));
};
const generate = (name: string): void => {
  const r = defaultRunGenerate(root, name);
  if (r.code !== 0) throw new Error(r.output);
};
const hash = (p: string): string => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');
const journal = (): { entries: { idx: number; when: number; tag: string }[] } =>
  JSON.parse(readFileSync(join(root, 'drizzle', 'meta', '_journal.json'), 'utf8'));

describe('db:renumber', () => {
  beforeAll(() => {
    mkdirSync(cacheDir, { recursive: true });
    root = mkdtempSync(join(cacheDir, 'renumber-'));
    git('init', '-q', '-b', 'main');
    writeFileSync(join(root, 'drizzle.config.ts'), config);
    schema('a');
    generate('init');
    git('add', '-A');
    git('commit', '-qm', 'base0');
    // Basis (dev): Migration 0001 für Tabelle b
    git('checkout', '-qb', 'devx');
    schema('a', 'b');
    generate('base_b');
    git('add', '-A');
    git('commit', '-qm', 'dev');
    git('update-ref', 'refs/remotes/origin/devx', 'HEAD');
    // Branch: ebenfalls Migration 0001, Tabelle c
    git('checkout', '-qb', 'feature', 'main');
    schema('a', 'c');
    generate('own_c');
    git('add', '-A');
    git('commit', '-qm', 'own');
  }, 120_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('Konfliktmarker erkennen', () => {
    expect(hasConflictMarkers('a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> o\n')).toBe(true);
    expect(hasConflictMarkers('const a = 1;\n')).toBe(false);
  });

  it('bricht bei Konfliktmarkern in schema.ts ab, ohne drizzle/ anzufassen', () => {
    // Merge-Ergebnis: Schema mit allen drei Tabellen
    schema('a', 'b', 'c');
    const ok = readFileSync(join(root, 'src', 'db', 'schema.ts'), 'utf8');
    writeFileSync(join(root, 'src', 'db', 'schema.ts'), `<<<<<<< HEAD\n${ok}=======\n${ok}>>>>>>> origin\n`);
    const before = hash('drizzle/meta/_journal.json');
    expect(() => renumber({ serverDir: root, baseRef: 'origin/devx' })).toThrow(/Konfliktmarker/);
    expect(hash('drizzle/meta/_journal.json')).toBe(before);
    writeFileSync(join(root, 'src', 'db', 'schema.ts'), ok);
  });

  it('bricht bei drizzle-kit-Rückfrage ab und stellt den Stand wieder her', () => {
    const before = hash('drizzle/meta/_journal.json');
    const prompt = (): { code: number; output: string; timedOut: boolean } => ({
      code: 0,
      output: 'Is vc column in a table created or renamed from another column?',
      timedOut: false,
    });
    expect(() => renumber({ serverDir: root, baseRef: 'origin/devx', runGenerate: prompt })).toThrow(/Rückfrage/);
    const hang = (): { code: null; output: string; timedOut: boolean } => ({ code: null, output: '', timedOut: true });
    expect(() => renumber({ serverDir: root, baseRef: 'origin/devx', runGenerate: hang })).toThrow(RenumberError);
    expect(hash('drizzle/meta/_journal.json')).toBe(before);
    expect(existsSync(join(root, 'drizzle', '0001_own_c.sql'))).toBe(true);
  });

  it('nummeriert neu, erhält SQL byte-identisch und lässt generate leer laufen', () => {
    const sqlHash = hash('drizzle/0001_own_c.sql');
    const res = renumber({ serverDir: root, baseRef: 'origin/devx' });
    expect(res.renamed).toEqual(['0001_own_c -> 0002_own_c']);

    const j = journal().entries;
    expect(j.map((e) => e.tag)).toEqual(['0000_init', '0001_base_b', '0002_own_c']);
    expect(j.map((e) => e.idx)).toEqual([0, 1, 2]);
    expect(j[2].when).toBeGreaterThan(j[1].when);
    expect(j[1].when).toBeGreaterThan(j[0].when);
    expect(hash('drizzle/0002_own_c.sql')).toBe(sqlHash);
    expect(existsSync(join(root, 'drizzle', '0001_own_c.sql'))).toBe(false);
    expect(existsSync(join(root, 'drizzle', 'meta', '0002_snapshot.json'))).toBe(true);

    const filesBefore = readdirSync(join(root, 'drizzle')).sort();
    const r = defaultRunGenerate(root, 'again');
    expect(r.code).toBe(0);
    expect(readdirSync(join(root, 'drizzle')).sort()).toEqual(filesBefore);
    expect(journal().entries).toHaveLength(3);
  }, 120_000);

  it('ist idempotent: zweiter Lauf ändert Nummern und SQL nicht', () => {
    const sqlHash = hash('drizzle/0002_own_c.sql');
    renumber({ serverDir: root, baseRef: 'origin/devx' });
    expect(journal().entries.map((e) => e.tag)).toEqual(['0000_init', '0001_base_b', '0002_own_c']);
    expect(hash('drizzle/0002_own_c.sql')).toBe(sqlHash);
  }, 120_000);
});
