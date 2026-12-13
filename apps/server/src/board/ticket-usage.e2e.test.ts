import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { TicketDetail } from '@ab/shared';
import { createTestApp, signIn } from '../test-utils';
import { DB, type Db } from '../db/db';
import { agentRuns, tickets } from '../db/schema';

describe('ticket detail usage (HIVE-89)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Cozy', key: 'CBS' }, cookies });
    await app.inject({
      method: 'POST',
      url: '/api/projects/CBS/tickets',
      payload: { title: 'Shop', storyPoints: 3 },
      cookies,
    });
  });
  afterEach(() => app.close());

  const detail = async () =>
    (await app.inject({ method: 'GET', url: '/api/tickets/CBS-1', cookies })).json<TicketDetail>();

  it('reports zero tokens and the story point budget before any tokens are used', async () => {
    const d = await detail();
    expect(d.usage?.tokensUsed).toBe(0);
    expect(d.usage?.tokenBudget).toBeGreaterThan(0);
  });

  it('sums the tokens of all runs and names the latest agent and the branch', async () => {
    const db = app.get<Db>(DB);
    const [t] = await db.select().from(tickets);
    await db.insert(agentRuns).values({ ticketId: t!.id, projectId: t!.projectId, role: 'developer', model: 'm', status: 'done', inputTokens: 100, outputTokens: 50, createdAt: new Date(Date.now() + 60_000) });
    await db.insert(agentRuns).values({ ticketId: t!.id, projectId: t!.projectId, role: 'reviewer', model: 'm', status: 'running', inputTokens: 10, outputTokens: 5, createdAt: new Date(Date.now() + 120_000) });
    const d = await detail();
    expect(d.usage?.tokensUsed).toBe(165);
    expect(d.usage?.agentRole).toBe('reviewer');
    expect(d.usage?.agentStatus).toBe('running');
    expect(d.usage?.branch).toContain('CBS-1');
  });
});
