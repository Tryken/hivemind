import { describe, expect, it } from 'vitest';
import { AgentRoleSchema, StoryPointsSchema } from './tickets';
import { HealthSchema } from './health';

describe('ticket schemas', () => {
  it('accepts Fibonacci story points only', () => {
    expect(StoryPointsSchema.safeParse(5).success).toBe(true);
    expect(StoryPointsSchema.safeParse(4).success).toBe(false);
  });

  it('knows the agent roles', () => {
    expect(AgentRoleSchema.options).toEqual(['orchestrator', 'consultant', 'developer', 'reviewer', 'designer', 'human']);
  });

  it('validates health payloads', () => {
    expect(HealthSchema.safeParse({ status: 'ok', version: '0.0.0', uptimeSeconds: 1 }).success).toBe(true);
    expect(HealthSchema.safeParse({ status: 'down', version: '0', uptimeSeconds: -1 }).success).toBe(false);
  });
});
