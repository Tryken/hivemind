import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../test-utils';
import { QueueService } from './queue.service';

describe('rate windows survive a server restart', () => {
  let app: NestFastifyApplication;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(() => app.close());

  it('saves the last known windows with the time and restores them', async () => {
    const q = app.get(QueueService);
    expect((await q.state()).windowsUpdatedAt).toBeNull();
    await q.reportWindows({ seven_day: { utilization: 51, resetsAt: null } });
    const at = (await q.state()).windowsUpdatedAt;
    expect(at).toEqual(expect.any(String));
    // a run's rate_limit_event (unknown utilization) does not move the time
    await q.reportWindows({ five_hour: { utilization: null, resetsAt: 5 } });
    expect((await q.state()).windowsUpdatedAt).toBe(at);
    // "restart": the in-memory state is gone, the saved one comes back
    Object.assign(q as unknown as Record<string, unknown>, { windows: {}, windowsAt: null, windowsLoaded: false });
    const state = await q.state();
    expect(state.windows?.seven_day).toEqual({ utilization: 51, resetsAt: null });
    expect(state.windowsUpdatedAt).toBe(at);
  });
});
