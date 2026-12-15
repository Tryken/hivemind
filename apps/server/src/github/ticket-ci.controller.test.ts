import { describe, expect, it, vi } from 'vitest';
import { TicketCiController } from './github.controller';
import type { TicketCiService } from './ticket-ci.service';

describe('TicketCiController', () => {
  const svc = { forProject: vi.fn().mockResolvedValue('p'), forTicket: vi.fn().mockResolvedValue('t'), start: vi.fn().mockResolvedValue({ started: 'CI' }) };
  const c = new TicketCiController(svc as unknown as TicketCiService);

  it('delegates reads and starts to the service', async () => {
    expect(await c.project('HIVE')).toBe('p');
    expect(await c.ticket('HIVE-1')).toBe('t');
    expect(await c.run('HIVE-1', { workflow: 'CI' })).toEqual({ started: 'CI' });
    expect(svc.start).toHaveBeenCalledWith('HIVE-1', { workflow: 'CI' });
  });

  it('rejects unknown workflows', () => {
    expect(() => c.run('HIVE-1', { workflow: 'Deploy' })).toThrow();
  });
});
