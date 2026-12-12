import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_CONFIG, mergeAgentConfig, pickModel, RoleConfigSchema } from './agents';

const cfg = mergeAgentConfig(DEFAULT_AGENT_CONFIG, {
  developer: { model: 'sonnet', modelTiers: [{ minPoints: 8, model: 'opus' }, { minPoints: 5, model: 'sonnet-x' }] },
});

describe('pickModel', () => {
  it('uses the highest matching tier', () => {
    expect(pickModel(cfg, 'developer', 3)).toBe('sonnet');
    expect(pickModel(cfg, 'developer', 4)).toBe('sonnet');
    expect(pickModel(cfg, 'developer', 5)).toBe('sonnet-x');
    expect(pickModel(cfg, 'developer', 7)).toBe('sonnet-x');
    expect(pickModel(cfg, 'developer', 8)).toBe('opus');
    expect(pickModel(cfg, 'developer', 13)).toBe('opus');
  });
  it('falls back without points or tiers', () => {
    expect(pickModel(cfg, 'developer', null)).toBe('sonnet');
    expect(pickModel(cfg, 'consultant', 13)).toBe('haiku');
  });
});

describe('modelTiers validation', () => {
  const base = { model: 'x' };
  it('defaults to empty', () => {
    expect(RoleConfigSchema.parse(base).modelTiers).toEqual([]);
  });
  it('rejects non story point thresholds and duplicates', () => {
    expect(RoleConfigSchema.safeParse({ ...base, modelTiers: [{ minPoints: 4, model: 'a' }] }).success).toBe(false);
    expect(RoleConfigSchema.safeParse({ ...base, modelTiers: [{ minPoints: 0, model: 'a' }] }).success).toBe(false);
    expect(
      RoleConfigSchema.safeParse({ ...base, modelTiers: [{ minPoints: 5, model: 'a' }, { minPoints: 5, model: 'b' }] })
        .success,
    ).toBe(false);
  });
  it('override replaces the list completely', () => {
    const m = mergeAgentConfig(cfg, { developer: { modelTiers: [] } });
    expect(m.developer.modelTiers).toEqual([]);
  });
});
