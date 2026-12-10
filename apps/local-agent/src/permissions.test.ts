import { describe, expect, it } from 'vitest';
import { decide } from './permissions';

// The policy itself is tested in packages/shared; here only that the local agent gets it.
describe('shared permissions re-export', () => {
  it('denies unknown tools', () => {
    expect(decide({ root: '/w', role: 'developer', tools: [], commands: [] }, 'Read', {}).behavior).toBe('deny');
  });
});
