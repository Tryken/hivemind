import { z } from 'zod';

/** F-04: story points use the Fibonacci scale. */
export const STORY_POINTS = [1, 2, 3, 5, 8, 13] as const;
export const StoryPointsSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(5),
  z.literal(8),
  z.literal(13),
]);
export type StoryPoints = (typeof STORY_POINTS)[number];

/** HIVE-30 */
export const TicketTypeSchema = z.enum(['story', 'bug']);
export type TicketType = z.infer<typeof TicketTypeSchema>;

/** F-10: agent roles; `human` for comments written in the UI. */
export const AgentRoleSchema = z.enum(['orchestrator', 'consultant', 'developer', 'reviewer', 'designer', 'human']);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

/** Live state shown on cards (AgentStatus in the design system). */
export const AgentStateSchema = z.enum(['working', 'waiting', 'idle', 'paused', 'done', 'error']);
export type AgentState = z.infer<typeof AgentStateSchema>;
