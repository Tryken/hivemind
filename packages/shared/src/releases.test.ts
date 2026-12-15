import { describe, expect, it } from 'vitest';
import { buildChangelog, changelogMarkdown, type ChangelogTicket } from './releases';

const t = (key: string, type: 'story' | 'bug' = 'story', extra: Partial<ChangelogTicket> = {}): ChangelogTicket => ({
  key,
  title: `Titel ${key}`,
  type,
  storyPoints: 3,
  ...extra,
});

describe('buildChangelog', () => {
  it('handles an empty set', () => {
    const c = buildChangelog([]);
    expect(c).toEqual({ features: [], fixes: [], count: 0 });
    expect(changelogMarkdown(c)).toBe('Keine fertigen Tickets seit dem letzten Release.');
  });

  it('lists only bugs under Fehlerbehebungen', () => {
    const c = buildChangelog([t('H-1', 'bug', { storyPoints: null })]);
    expect(c.features).toEqual([]);
    expect(changelogMarkdown(c)).toBe('## Fehlerbehebungen\n- H-1: Titel H-1');
  });

  it('skips umbrella tickets and duplicates', () => {
    const c = buildChangelog([t('H-1', 'story', { umbrella: true }), t('H-2'), t('H-2'), t('H-3', 'bug')]);
    expect(c.count).toBe(2);
    expect(changelogMarkdown(c)).toBe('## Neu\n- H-2: Titel H-2 (3 Punkte)\n\n## Fehlerbehebungen\n- H-3: Titel H-3 (3 Punkte)');
  });
});
