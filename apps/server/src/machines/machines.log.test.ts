import { describe, expect, it, vi } from 'vitest';
import { MACHINE_LOG_MAX_BYTES } from '@ab/shared';
import { MachinesService } from './machines.service';

/** HIVE-155: stored app log per machine, at most 10 MB, oldest entries first out */
function setup(stored: { text: string; updatedAt: Date } | null, machineExists = true) {
  let saved = '';
  const db = {
    select: () => ({
      from: (t: { machineId?: unknown }) => ({
        where: async () => (t.machineId ? (stored ? [stored] : []) : machineExists ? [{ id: 'm1', name: 'PC' }] : []),
      }),
    }),
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: async (o: { set: { text: string } }) => {
          saved = o.set.text;
        },
      }),
    }),
  };
  const svc = new MachinesService(db as never, { emit: vi.fn() } as never, { onChange: vi.fn() } as never);
  return { svc, saved: () => saved };
}

const entry = (i: number, size = 100) => `2026-12-16T10:00:${String(i % 60).padStart(2, '0')}.000Z INFO ${i} ${'x'.repeat(size)}`;

describe('MachinesService stored log (HIVE-155)', () => {
  it('appends pushed lines to the stored text', async () => {
    const { svc, saved } = setup({ text: entry(1), updatedAt: new Date() });
    await svc.appendLog('m1', [entry(2), entry(3)]);
    expect(saved().split('\n')).toEqual([entry(1), entry(2), entry(3)]);
  });

  it('ignores empty pushes', async () => {
    const { svc, saved } = setup(null);
    await svc.appendLog('m1', []);
    expect(saved()).toBe('');
  });

  it('keeps at most 10 MB per machine and drops the oldest entries first', async () => {
    const big = Array.from({ length: 1045 }, (_, i) => entry(i, 10_000)).join('\n'); // about 10.48 MB, plus the push goes over
    const { svc, saved } = setup({ text: big, updatedAt: new Date() });
    await svc.appendLog('m1', [entry(5000, 10_000), entry(5001, 10_000)]);
    const text = saved();
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MACHINE_LOG_MAX_BYTES);
    expect(text.endsWith(entry(5001, 10_000))).toBe(true);
    expect(text.startsWith('2026-12-16T')).toBe(true); // cut at an entry boundary
    expect(text).not.toContain(` INFO 0 x`);
  });

  it('cuts a single huge tail without a boundary', async () => {
    const { svc, saved } = setup({ text: 'y'.repeat(MACHINE_LOG_MAX_BYTES), updatedAt: new Date() });
    await svc.appendLog('m1', ['z'.repeat(50)]);
    expect(Buffer.byteLength(saved())).toBeLessThanOrEqual(MACHINE_LOG_MAX_BYTES);
  });

  it('reads the last entries, merging stack lines, and is empty without a log', async () => {
    const text = [entry(1), `${entry(2)}\n  at a\n  at b`, entry(3)].join('\n');
    const { svc } = setup({ text, updatedAt: new Date('2026-12-16T10:00:00Z') });
    const r = await svc.storedLog('m1', 2);
    expect(r.lines).toEqual([`${entry(2)}\n  at a\n  at b`, entry(3)]);
    expect(r.updatedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(await setup(null).svc.storedLog('m1')).toEqual({ lines: [], updatedAt: null });
    await expect(setup(null, false).svc.storedLog('x')).rejects.toThrow('Rechner nicht gefunden');
  });

  it('accepts pushes over the tunnel handler and rejects broken ones', async () => {
    const { svc, saved } = setup(null);
    await expect(svc.handleRequest('m1', 'machine.log.push', { lines: [entry(1)] })).resolves.toEqual({ ok: true });
    expect(saved()).toBe(entry(1));
    await expect(svc.handleRequest('m1', 'machine.log.push', { lines: 'x' })).rejects.toThrow();
  });
});
