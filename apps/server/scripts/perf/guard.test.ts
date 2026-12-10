import { describe, expect, it } from 'vitest';
import { checkSeedTarget } from './guard';
import { generate, TICKET_COUNT, COMMENT_COUNT } from './data';

const ok = 'postgres://u:secret@localhost:5432/hivemind_dev';

describe('perf seed guard', () => {
  it('accepts local dev/test databases with confirmation', () => {
    expect(checkSeedTarget(ok, '1')).toBeNull();
    expect(checkSeedTarget('postgres://u:p@127.0.0.1/app_test', '1')).toBeNull();
  });
  it('rejects missing, invalid, remote, unnamed and unconfirmed targets without leaking the URL', () => {
    const results = [
      checkSeedTarget(undefined, '1'),
      checkSeedTarget('kein url', '1'),
      checkSeedTarget('postgres://u:secret@db.example.com/hivemind_dev', '1'),
      checkSeedTarget('postgres://u:secret@localhost/hivemind', '1'),
      checkSeedTarget(ok, undefined),
    ];
    for (const r of results) {
      expect(r).toBeTruthy();
      expect(r).not.toContain('secret');
    }
  });
});

describe('perf seed data', () => {
  it('is deterministic and covers all columns', () => {
    const a = generate(6);
    expect(JSON.stringify(a)).toBe(JSON.stringify(generate(6)));
    expect(a.tickets).toHaveLength(TICKET_COUNT);
    expect(a.comments).toHaveLength(COMMENT_COUNT);
    expect(new Set(a.tickets.map((t) => t.columnIndex)).size).toBe(6);
  });
});
