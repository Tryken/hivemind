import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@ab/shared';
import { MobileHeader } from './MobileHeader';

const project = { id: 'p', key: 'HIVE', name: 'Hivemind', paused: false, maxParallelAgents: 2 } as unknown as Project;

function setup(over: Partial<Parameters<typeof MobileHeader>[0]> = {}) {
  const onTypeFilter = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MobileHeader
          project={project}
          limitText={null}
          activeFilters={0}
          typeFilter="all"
          onTypeFilter={onTypeFilter}
          backlogCount={3}
          showBacklog
          filters={<span>Filterleisten</span>}
          {...over}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onTypeFilter };
}

describe('MobileHeader', () => {
  it('shows name and one actions button, sheet opens and closes', () => {
    setup({ limitText: '5h-Limit erreicht', activeFilters: 2 });
    expect(screen.getByRole('link', { name: /Hivemind/ })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('5h-Limit');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Filterleisten')).toBeTruthy();
    expect(screen.getByText('Backlog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes the type filter in the sheet', () => {
    const { onTypeFilter } = setup({ typeFilter: 'bug' });
    fireEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Story' }));
    expect(onTypeFilter).toHaveBeenCalledWith('story');
  });
});
