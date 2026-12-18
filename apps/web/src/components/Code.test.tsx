import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketCode } from '@ab/shared';
import { CodeSection, ago } from './Code';

const ci = { linked: true, branch: 'HIVE-1-x', state: 'success', checkedAt: null, runs: [], error: null };

const code: TicketCode = {
  linked: true,
  branch: 'HIVE-1-x',
  base: 'dev',
  links: {
    branch: 'https://github.com/o/r/tree/HIVE-1-x',
    compare: 'https://github.com/o/r/compare/dev...HIVE-1-x',
    commits: 'https://github.com/o/r/commits/HIVE-1-x',
  },
  state: 'ok',
  error: null,
  ahead: 5,
  lastCommitAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  lastCommitMessage: 'x',
  additions: 14,
  deletions: 9,
  truncated: false,
  files: [
    { filename: 'a.ts', status: 'new', additions: 10, deletions: 0, url: 'https://github.com/o/r/compare/dev...HIVE-1-x#diff-aaa' },
    { filename: 'b.ts', status: 'changed', additions: 4, deletions: 2, url: 'https://github.com/o/r/compare/dev...HIVE-1-x#diff-bbb' },
    { filename: 'c.ts', status: 'deleted', additions: 0, deletions: 7, url: 'https://github.com/o/r/compare/dev...HIVE-1-x#diff-ccc' },
  ],
};

const respond = (c: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = String(url).endsWith('/code') ? c : ci;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );

const ui = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CodeSection ticketKey="HIVE-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('CodeSection', () => {
  it('shows branch, CI, commit line and three GitHub links', async () => {
    respond(code);
    ui();
    expect(await screen.findByText('HIVE-1-x')).toBeTruthy();
    expect(await screen.findByRole('img', { name: 'CI grün' })).toBeTruthy();
    expect(screen.getByText(/5 Commits vor dev, letzter/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Branch' }).getAttribute('href')).toBe('https://github.com/o/r/tree/HIVE-1-x');
    expect(screen.getByRole('link', { name: 'Änderungen gegen dev' }).getAttribute('href')).toBe('https://github.com/o/r/compare/dev...HIVE-1-x');
    expect(screen.getByRole('link', { name: 'Commits' }).getAttribute('href')).toBe('https://github.com/o/r/commits/HIVE-1-x');
  });

  it('expands the file list with status, +/- and total', async () => {
    respond(code);
    ui();
    const toggle = await screen.findByRole('button', { name: /3 Dateien geändert/ });
    expect(toggle.textContent).toContain('+14');
    expect(toggle.textContent).toContain('−9');
    expect(screen.queryByText('a.ts')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText('neu')).toBeTruthy();
    expect(screen.getByText('geändert')).toBeTruthy();
    expect(screen.getByText('gelöscht')).toBeTruthy();
    expect(screen.getByText('a.ts').closest('a')?.getAttribute('href')).toBe('https://github.com/o/r/compare/dev...HIVE-1-x#diff-aaa');
  });

  it('warns when the file list is cut at 300', async () => {
    respond({ ...code, truncated: true });
    ui();
    fireEvent.click(await screen.findByRole('button', { name: /Dateien geändert/ }));
    expect(screen.getByText(/höchstens 300 Dateien/)).toBeTruthy();
  });

  it('shows "Kein Branch" without links', async () => {
    respond({ ...code, branch: null, links: null, ahead: null, files: [] });
    ui();
    expect(await screen.findByText('Kein Branch')).toBeTruthy();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows only the branch name without GitHub link', async () => {
    respond({ ...code, linked: false, links: null, ahead: null, files: [] });
    ui();
    expect(await screen.findByText('HIVE-1-x')).toBeTruthy();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText(/nicht verbunden/)).toBeTruthy();
  });

  it('shows an empty state for a deleted branch and a hint on GitHub errors', async () => {
    respond({ ...code, state: 'gone', files: [], ahead: null });
    const first = ui();
    expect(await screen.findByText('Branch nicht mehr auf GitHub')).toBeTruthy();
    first.unmount();
    respond({ ...code, state: 'error', error: 'x', files: [], ahead: null });
    ui();
    expect(await screen.findByText('GitHub nicht erreichbar')).toBeTruthy();
    expect(screen.getByText('HIVE-1-x')).toBeTruthy();
  });

  it('copies the branch name', async () => {
    respond(code);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    ui();
    fireEvent.click(await screen.findByRole('button', { name: 'Branch HIVE-1-x kopieren' }));
    expect(writeText).toHaveBeenCalledWith('HIVE-1-x');
  });

  it('formats relative times', () => {
    const now = Date.parse('2026-01-01T10:00:00Z');
    expect(ago('2026-01-01T09:59:40Z', now)).toBe('vor weniger als einer Minute');
    expect(ago('2026-01-01T09:50:00Z', now)).toBe('vor 10 Minuten');
    expect(ago('2026-01-01T09:00:00Z', now)).toBe('vor 1 Stunde');
    expect(ago('2025-12-27T10:00:00Z', now)).toBe('vor 5 Tagen');
  });
});
