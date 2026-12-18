import { describe, expect, it } from 'vitest';
import { decideWatchdog, emptyState, MAX_RESTARTS, RESTART_WINDOW_MS, taskArgs, WATCHDOG_TASK } from './watchdog';

const NOW = 1_000_000_000;

describe('Neustart-Wächter (HIVE-232)', () => {
  it('does not restart after a clean exit', () => {
    expect(decideWatchdog(false, emptyState(), NOW).action).toBe('none');
  });

  it('restarts after a crash and records it', () => {
    const r = decideWatchdog(true, emptyState(), NOW);
    expect(r.action).toBe('restart');
    expect(r.state.restarts).toEqual([NOW]);
  });

  it('stops after 3 restarts in 10 minutes and stays halted', () => {
    let s = emptyState();
    for (let i = 0; i < MAX_RESTARTS; i++) {
      const r = decideWatchdog(true, s, NOW + i * 60_000);
      expect(r.action).toBe('restart');
      s = r.state;
    }
    const stop = decideWatchdog(true, s, NOW + 4 * 60_000);
    expect(stop.action).toBe('stop');
    expect(stop.state.halted).toBe(true);
    expect(decideWatchdog(true, stop.state, NOW + 5 * 60_000).action).toBe('none');
  });

  it('forgets restarts older than the window', () => {
    const old = { restarts: [NOW, NOW + 1, NOW + 2], halted: false };
    expect(decideWatchdog(true, old, NOW + RESTART_WINDOW_MS + 10).action).toBe('restart');
  });

  it('builds the schtasks arguments', () => {
    const create = taskArgs(true, 'C:\\App\\Hivemind.exe');
    expect(create).toContain('/Create');
    expect(create).toContain('"C:\\App\\Hivemind.exe" --watchdog --hidden');
    expect(taskArgs(false, 'x')).toEqual(['/Delete', '/TN', WATCHDOG_TASK, '/F']);
  });
});
