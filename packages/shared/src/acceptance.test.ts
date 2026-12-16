import { describe, expect, it } from 'vitest';
import { acceptanceComplete, bugDescription, parseCriteria } from './board';

describe('acceptance (HIVE-125)', () => {
  it('reads only the items of the Akzeptanzkriterien section', () => {
    const d = '## Problem\n- [ ] nein\n## Akzeptanzkriterien\n- [ ] A\n- [x] B\n* [ ] A\n## Hinweis\n- [ ] nein';
    expect(parseCriteria(d)).toEqual(['A', 'B']);
  });
  it('falls back to all checklist items without the heading and handles none', () => {
    expect(parseCriteria('- [ ] X\ntext')).toEqual(['X']);
    expect(parseCriteria('nur Text')).toEqual([]);
  });
  it('is complete when every criterion is ticked or skipped', () => {
    expect(acceptanceComplete([], undefined)).toBe(true);
    expect(acceptanceComplete(['A', 'B'], { A: 'checked' })).toBe(false);
    expect(acceptanceComplete(['A', 'B'], { A: 'checked', B: 'skipped' })).toBe(true);
  });
  it('prefills the repro steps', () => {
    const d = bugDescription('X-1', 'klick', 'Dialog');
    expect(d).toContain('X-1');
    expect(d).toContain('## Schritte zum Nachstellen\n\nklick');
    expect(d).toContain('## Erwartet\n\nDialog');
  });
});
