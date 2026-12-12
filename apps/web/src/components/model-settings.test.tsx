import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ModelSettings } from '@ab/shared';
import { mockApi, renderAt, status } from '../test-utils';
import { ModelSettingsCard } from './ModelSettingsCard';

const settings = (): ModelSettings => ({
  consultant: { model: 'haiku', modelTiers: [{ minPoints: 5, model: 'sonnet' }] },
  developer: { model: 'sonnet', modelTiers: [] },
  reviewer: { model: 'sonnet', modelTiers: [] },
  designer: { model: 'sonnet', modelTiers: [] },
});
const render = () => renderAt(<ModelSettingsCard projectKey="CBS" />, '/p/CBS/settings', '/p/:projectKey/settings');

describe('ModelSettingsCard', () => {
  it('shows tiers and the empty state, adds and removes a tier and saves', async () => {
    const calls = mockApi({
      'GET /projects/CBS/model-settings': settings,
      'PATCH /projects/CBS/model-settings': (b) => b,
    });
    render();
    expect(await screen.findByLabelText('Modell Stufe Consultant 1')).toBeTruthy();
    expect(screen.getAllByText(/Keine Stufen/)).toHaveLength(3);

    fireEvent.click(screen.getAllByRole('button', { name: 'Stufe hinzufügen' })[1]!);
    fireEvent.change(await screen.findByLabelText('Modell Stufe Entwickler 1'), { target: { value: 'opus' } });
    fireEvent.change(screen.getByLabelText('Schwelle Entwickler 1'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Stufe 1 von Consultant entfernen' }));
    expect(screen.queryByLabelText('Modell Stufe Consultant 1')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Modelle speichern' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({
      consultant: { model: 'haiku', modelTiers: [] },
      developer: { model: 'sonnet', modelTiers: [{ minPoints: 8, model: 'opus' }] },
    });
  });

  it('shows an error when loading fails', async () => {
    mockApi({ 'GET /projects/CBS/model-settings': () => status(500, 'Kaputt') });
    render();
    expect(await screen.findByText(/Kaputt/)).toBeTruthy();
  });

  it('shows the server error when saving fails', async () => {
    mockApi({
      'GET /projects/CBS/model-settings': settings,
      'PATCH /projects/CBS/model-settings': () => status(400, 'Ungültig'),
    });
    render();
    await screen.findByLabelText('Modell Stufe Consultant 1');
    fireEvent.click(screen.getByRole('button', { name: 'Modelle speichern' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
