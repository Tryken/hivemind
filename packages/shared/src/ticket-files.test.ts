import { describe, expect, it } from 'vitest';
import { fileListsOverlap, parseTicketFiles } from './ticket-files';

describe('parseTicketFiles (HIVE-226)', () => {
  it('reads the bullet list of the section', () => {
    const d = '## Ziel\n- x\n\n## Dateien\n- apps/a/b.ts\n* `apps/c/*`\n\n## Risiken\n- nope';
    expect(parseTicketFiles(d)).toEqual(['apps/a/b.ts', 'apps/c/*']);
  });
  it('returns an empty list without the section', () => {
    expect(parseTicketFiles('## Ziel\n- x')).toEqual([]);
    expect(parseTicketFiles(null)).toEqual([]);
  });
});

describe('fileListsOverlap', () => {
  it('detects equal files, folders and globs', () => {
    expect(fileListsOverlap(['a/b.ts'], ['a/b.ts'])).toBe(true);
    expect(fileListsOverlap(['a'], ['a/b.ts'])).toBe(true);
    expect(fileListsOverlap(['a/*'], ['a/x/b.ts'])).toBe(true);
    expect(fileListsOverlap(['a/*'], ['a/x/*'])).toBe(true);
    expect(fileListsOverlap(['a/*.ts'], ['a/b.ts'])).toBe(true);
  });
  it('lets disjoint lists pass', () => {
    expect(fileListsOverlap(['a/b.ts'], ['a/c.ts'])).toBe(false);
    expect(fileListsOverlap(['a/*'], ['b/c.ts'])).toBe(false);
    expect(fileListsOverlap(['a/*'], ['b/*'])).toBe(false);
    expect(fileListsOverlap([], ['a'])).toBe(false);
  });
});
