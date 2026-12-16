import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { acquireInstanceLock, clearUpdateMarker, updateInProgress, UPDATE_WAIT_MS, writeUpdateMarker } from './instance-lock';

const marker = () => join(mkdtempSync(join(tmpdir(), 'hm-lock-')), 'update.marker');

describe('instance lock after an update', () => {
  it('takes the lock at once and clears a marker', async () => {
    const m = marker();
    writeUpdateMarker(m, 1000);
    const request = vi.fn(() => true);
    expect(await acquireInstanceLock({ request, marker: m, now: () => 1000 })).toBe(true);
    expect(request).toHaveBeenCalledWith({ retry: 0 });
    expect(existsSync(m)).toBe(false);
  });

  it('gives up at once without an update (a second start by the user)', async () => {
    const request = vi.fn(() => false);
    expect(await acquireInstanceLock({ request, marker: marker() })).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('waits for the old app during an update, then takes the lock', async () => {
    const m = marker();
    let t = 0;
    writeUpdateMarker(m, t);
    const answers = [false, false, true];
    const request = vi.fn((_data: { retry: number }) => answers.shift()!);
    const sleep = vi.fn(async (ms: number) => void (t += ms));
    expect(await acquireInstanceLock({ request, marker: m, now: () => t, sleep })).toBe(true);
    expect(request.mock.calls.map((c) => c[0])).toEqual([{ retry: 0 }, { retry: 1 }, { retry: 2 }]);
  });

  it('stops waiting after the limit', async () => {
    const m = marker();
    let t = 0;
    writeUpdateMarker(m, t);
    const sleep = async (ms: number) => void (t += ms);
    // the marker stays fresh (rewritten), the time limit of the wait still ends it
    const request = vi.fn(() => {
      writeUpdateMarker(m, t);
      return false;
    });
    expect(await acquireInstanceLock({ request, marker: m, now: () => t, sleep })).toBe(false);
    expect(t).toBeGreaterThanOrEqual(UPDATE_WAIT_MS);
  });

  it('treats old, broken or missing markers as no update', () => {
    const m = marker();
    expect(updateInProgress(m)).toBe(false);
    writeUpdateMarker(m, 0);
    expect(updateInProgress(m, UPDATE_WAIT_MS)).toBe(false);
    expect(updateInProgress(m, 10)).toBe(true);
    expect(updateInProgress(m, -1)).toBe(false);
    writeFileSync(m, 'kaputt');
    expect(updateInProgress(m, 10)).toBe(false);
    clearUpdateMarker(m);
    clearUpdateMarker(m);
    expect(existsSync(m)).toBe(false);
    writeUpdateMarker(join(m, 'nope', 'x'));
  });
});
