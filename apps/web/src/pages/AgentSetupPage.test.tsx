import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AgentSetupPage } from './AgentSetupPage';
import { agentSetupApi } from '../api/agentSetup';

describe('AgentSetupPage (HIVE-215)', () => {
  it('zeigt den Fehlerzustand, wenn der Agent nicht lädt', async () => {
    vi.spyOn(agentSetupApi, 'agent').mockRejectedValue(new Error('x'));
    vi.spyOn(agentSetupApi, 'versions').mockResolvedValue([]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/agents/a1/einrichtung']}>
          <Routes>
            <Route path="/agents/:id/einrichtung" element={<AgentSetupPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Agent nicht ladbar')).toBeTruthy();
  });
});
