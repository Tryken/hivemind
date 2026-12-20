import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { CreateTicketInputSchema } from '@ab/shared';
import { mockApi, renderAt } from '../test-utils';
import { ArchivePage } from './ArchivePage';

describe('HIVE-263', () => {
  it('Archiv-Ansicht zeigt im Fehlerfall den Fehlerzustand statt des Ladebalkens', async () => {
    mockApi({});
    renderAt(<ArchivePage />, '/p/HIVE/archive', '/p/:projectKey/archive');
    expect(await screen.findByRole('button', { name: /Erneut|Nochmal/ })).toBeTruthy();
    expect(screen.queryByLabelText('Lädt')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Archiv' })).toBeTruthy();
  });

  it('leerer Titel liefert eine deutsche Meldung', () => {
    const r = CreateTicketInputSchema.safeParse({ title: '  ' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe('Gib einen Titel ein');
  });
});
