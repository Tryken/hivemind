import { describe, expect, it } from 'vitest';
import { roleSlotAvailable, slotReservationError } from './agents';

describe('HIVE-209 slotReservationError', () => {
  it('accepts reservations within the project maximum', () => {
    expect(slotReservationError({ developer: { reserved: 2 }, reviewer: { reserved: 1 } }, 3)).toBeNull();
  });
  it('rejects a sum above the project maximum', () => {
    expect(slotReservationError({ developer: { reserved: 2 }, reviewer: { reserved: 2 } }, 3)).toMatch(/übersteigen/);
  });
  it('rejects a reservation above the role maximum', () => {
    expect(slotReservationError({ developer: { reserved: 2, max: 1 } }, 5)).toMatch(/größer/);
  });
});

describe('HIVE-209 roleSlotAvailable', () => {
  const roles = { developer: { reserved: 1 }, reviewer: { reserved: 1, max: 2 } };
  it('lets a role use its reservation', () => {
    expect(roleSlotAvailable({ role: 'reviewer', limit: 2, running: { developer: 1 }, roles })).toBe(true);
  });
  it('keeps unused reservations of others free', () => {
    expect(roleSlotAvailable({ role: 'designer', limit: 2, running: { developer: 1 }, roles })).toBe(false);
    expect(roleSlotAvailable({ role: 'designer', limit: 3, running: { developer: 1 }, roles })).toBe(true);
  });
  it('respects maximum and limit', () => {
    expect(roleSlotAvailable({ role: 'reviewer', limit: 5, running: { reviewer: 2 }, roles })).toBe(false);
    expect(roleSlotAvailable({ role: 'developer', limit: 1, running: { developer: 1 }, roles })).toBe(false);
  });
});
