import { describe, expect, it } from 'vitest';
import {
  ArchiveAfterDaysSchema,
  applyBugTemplate,
  BUG_TEMPLATE,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  DEFAULT_COLUMNS,
  MAX_TAGS_PER_TICKET,
  TagSchema,
  TagsSchema,
  isSystemTag,
  isWaitColumnName,
  isDoneColumn,
  UpdateGlobalSettingsInputSchema,
  CreateProjectInputSchema,
  CreateTicketInputSchema,
  formatAttachmentRef,
  parseAttachmentRef,
  parseTicketKey,
  ticketKey,
  UpdateColumnInputSchema,
  UpdateTicketInputSchema,
} from './board';

describe('tags (HIVE-22)', () => {
  it('normalises, de-duplicates and limits tags', () => {
    expect(TagsSchema.parse([' UI ', 'ui', 'Bug Fix', 'api_v2'])).toEqual(['ui', 'bug fix', 'api_v2']);
    expect(TagsSchema.safeParse(['']).success).toBe(false);
    expect(TagsSchema.safeParse(['a'.repeat(25)]).success).toBe(false);
    expect(TagsSchema.safeParse(['<b>']).success).toBe(false);
    expect(TagsSchema.safeParse(['-x']).success).toBe(false);
    expect(TagsSchema.safeParse(Array.from({ length: MAX_TAGS_PER_TICKET + 1 }, (_, i) => `t${i}`)).success).toBe(false);
    expect(UpdateTicketInputSchema.safeParse({ tags: [] }).success).toBe(true);
  });
  it('reserves the system tags and knows both wait column names', () => {
    expect(TagSchema.safeParse('Rückfrage').success).toBe(false);
    expect(TagSchema.safeParse('FREIGABE').success).toBe(false);
    expect(isSystemTag(' freigabe ')).toBe(true);
    expect(isSystemTag('ui')).toBe(false);
    expect(DEFAULT_COLUMNS.filter((c) => isWaitColumnName(c.name))).toHaveLength(1);
    expect(isWaitColumnName('rückfrage')).toBe(true);
    expect(isWaitColumnName('Rückfrage / Freigabe')).toBe(true);
    expect(isWaitColumnName('Bereit')).toBe(false);
  });
});

describe('archive settings (HIVE-3)', () => {
  it('accepts whole numbers >= 1 only', () => {
    expect(DEFAULT_ARCHIVE_AFTER_DAYS).toBe(14);
    expect(ArchiveAfterDaysSchema.safeParse(1).success).toBe(true);
    for (const bad of [0, -3, 1.5, '7']) expect(ArchiveAfterDaysSchema.safeParse(bad).success).toBe(false);
    expect(UpdateGlobalSettingsInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateGlobalSettingsInputSchema.safeParse({ archiveAfterDays: 30 }).success).toBe(true);
  });
  it('recognises the done column by name', () => {
    expect(isDoneColumn(' fertig ')).toBe(true);
    expect(isDoneColumn('Bereit')).toBe(false);
  });
});

describe('ticket type (HIVE-30)', () => {
  it('defaults to story and rejects unknown types', () => {
    expect(CreateTicketInputSchema.parse({ title: 'x' }).type).toBe('story');
    expect(CreateTicketInputSchema.parse({ title: 'x', type: 'bug' }).type).toBe('bug');
    expect(CreateTicketInputSchema.safeParse({ title: 'x', type: 'epic' }).success).toBe(false);
    expect(UpdateTicketInputSchema.safeParse({ type: 'bug' }).success).toBe(true);
    expect(UpdateTicketInputSchema.safeParse({ type: 'epic' }).success).toBe(false);
  });
  it('fills the bug template only into an empty description', () => {
    expect(applyBugTemplate('bug', '')).toBe(BUG_TEMPLATE);
    expect(applyBugTemplate('bug', '  \n')).toBe(BUG_TEMPLATE);
    expect(applyBugTemplate('bug', 'Eigener Text')).toBe('Eigener Text');
    expect(applyBugTemplate('story', '')).toBe('');
    for (const h of ['## Schritte zum Nachstellen', '## Erwartet', '## Tatsächlich']) expect(BUG_TEMPLATE).toContain(h);
  });
});

describe('board schemas', () => {
  it('normalises project keys', () => {
    expect(CreateProjectInputSchema.parse({ name: 'Cozy', key: ' cozy ' }).key).toBe('COZY');
    expect(CreateProjectInputSchema.safeParse({ name: 'Cozy', key: '1AB' }).success).toBe(false);
  });

  it('fills ticket defaults', () => {
    expect(CreateTicketInputSchema.parse({ title: 'Speichern' })).toEqual({
      title: 'Speichern',
      type: 'story',
      description: '',
      priority: 2,
      storyPoints: null,
    });
  });

  it('rejects empty updates', () => {
    expect(UpdateTicketInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateColumnInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateTicketInputSchema.safeParse({ storyPoints: 4 }).success).toBe(false);
  });

  it('formats and parses ticket keys', () => {
    expect(ticketKey('COZY', 12)).toBe('COZY-12');
    expect(parseTicketKey('COZY-12')).toEqual({ projectKey: 'COZY', number: 12 });
    expect(parseTicketKey('cozy-12')).toBeNull();
  });

  it('formats and parses attachment references', () => {
    const id = '0F8FAD5B-d9cb-469f-a165-70867728950e';
    expect(formatAttachmentRef('HM-12', id)).toBe(`attachment:HM-12/${id}`);
    expect(parseAttachmentRef(` attachment:hm-12/${id} `)).toEqual({ ticketKey: 'HM-12', id: id.toLowerCase() });
    expect(parseAttachmentRef('attachment:HM-12/nope')).toBeNull();
    expect(parseAttachmentRef(`see attachment:HM-12/${id}`)).toBeNull();
  });
});
