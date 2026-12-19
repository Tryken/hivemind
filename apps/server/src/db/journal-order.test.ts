import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER } from './db';

/**
 * Drizzle applies a migration only if its `when` is newer than the last applied one. A branch that generated its
 * migration before another one was merged gets an older timestamp, and production silently skips it
 * (0039_orchestrator_approval: "column does not exist", server down on 19.12.2026).
 */
describe('migration journal', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as {
    entries: { idx: number; when: number; tag: string }[];
  };

  it('numbers migrations without gaps and with strictly increasing timestamps', () => {
    journal.entries.forEach((e, i) => {
      expect(e.idx, e.tag).toBe(i);
      expect(e.tag.startsWith(String(i).padStart(4, '0')), e.tag).toBe(true);
      if (i > 0) expect(e.when, `${e.tag} must be newer than ${journal.entries[i - 1]!.tag}`).toBeGreaterThan(journal.entries[i - 1]!.when);
    });
  });
});
