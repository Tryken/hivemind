import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Machine, MachineHealth as Health } from '@ab/shared';
import { MachineHealth, formatBytes } from './MachineHealth';
import { mockApi, renderAt } from '../test-utils';

const GB = 1024 ** 3;
const health = (free: number): Health => ({
  measuredAt: new Date().toISOString(),
  worktrees: { count: 110, bytes: 41 * GB },
  caches: { generations: 27, bytes: 18 * GB, newestComplete: true },
  trash: { folders: 18, bytes: 7 * GB },
  disk: { drive: 'C:', freeBytes: free, totalBytes: 476 * GB },
  lastCleanup: {
    at: new Date().toISOString(),
    trigger: 'start',
    removed: { worktrees: 14, caches: 3, trash: 6 },
    skipped: [{ what: 'HIVE-118', reason: 'Lauf aktiv' }],
    errors: ['Zugriff verweigert'],
  },
  checks: [
    { id: 'git', label: 'Git', status: 'ok', text: '2.47.1' },
    { id: 'codegraph', label: 'CodeGraph', status: 'bad', text: 'Nicht gefunden' },
  ],
});
const machine = (over: Partial<Machine>): Machine => ({
  id: 'm1',
  name: 'Werkstatt-PC',
  online: true,
  appVersion: '0.14.2',
  lastSeenAt: null,
  revokedAt: null,
  claudeTokenEnabled: false,
  health: health(6 * GB),
  createdAt: new Date().toISOString(),
  ...over,
});

describe('MachineHealth', () => {
  it('formats bytes', () => {
    expect(formatBytes(6.4 * GB)).toBe('6,4 GB');
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 MB');
  });

  it('shows values, the low-space warning and the last result', () => {
    renderAt(<MachineHealth m={machine({})} />, '/');
    expect(screen.getByText('Nur noch 6,0 GB frei')).toBeTruthy();
    expect(screen.getByText('110')).toBeTruthy();
    expect(screen.getByText(/HIVE-118 \(Lauf aktiv\)/)).toBeTruthy();
    expect(screen.getByText(/Zugriff verweigert/)).toBeTruthy();
    expect(screen.getByText('Nicht gefunden')).toBeTruthy();
  });

  it('has no warning with enough space, locks the button offline', () => {
    renderAt(<MachineHealth m={machine({ online: false, health: health(200 * GB) })} />, '/');
    expect(screen.queryByText(/Nur noch/)).toBeNull();
    expect((screen.getByRole('button', { name: /Jetzt aufräumen/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Stand:/)).toBeTruthy();
  });

  it('shows the empty state without values', () => {
    renderAt(<MachineHealth m={machine({ health: null })} />, '/');
    expect(screen.getByText('Noch keine Messwerte')).toBeTruthy();
  });

  it('runs the cleanup and reports a busy machine', async () => {
    const calls = mockApi({
      'POST /machines/:id/cleanup': () => ({ result: 'busy', activeTickets: ['HIVE-118'] }),
    });
    renderAt(<MachineHealth m={machine({})} />, '/');
    await userEvent.click(screen.getByRole('button', { name: /Jetzt aufräumen/ }));
    await waitFor(() => expect(calls.some((c) => c.path === '/machines/m1/cleanup')).toBe(true));
  });
});
