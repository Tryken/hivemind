import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AgentPromptVersion, LibraryAgent, SetupChatState } from '@ab/shared';
import { createTestApp, sessionCookie } from '../test-utils';
import { AgentSetupService } from './agent-setup.service';

describe('agent setup chat (HIVE-215)', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;
  const call = (method: 'GET' | 'POST', url: string, body?: unknown) =>
    app.inject({ method, url: `/api${url}`, payload: body as object, cookies });

  beforeEach(async () => {
    app = await createTestApp();
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'sven', password: 'a-long-test-passphrase' } });
    cookies = sessionCookie(setup);
  });
  afterEach(async () => {
    await app.close();
  });

  const agent = async () => (await call('POST', '/agents', { name: 'Helfer', basePrompt: 'v1', modelRule: { model: 'sonnet' } })).json() as LibraryAgent;

  it('stores messages, applies only after confirmation and can discard', async () => {
    const a = await agent();
    const svc = app.get(AgentSetupService);
    expect((await call('POST', `/agents/${a.id}/setup-chat`, { body: '' })).statusCode).toBe(400);
    const sent = (await call('POST', `/agents/${a.id}/setup-chat`, { body: 'Sei knapper' })).json() as SetupChatState;
    expect(sent.messages.map((m) => m.author)).toEqual(['user', 'orchestrator']);

    const m = await svc.propose(a.id, 'Vorschlag', { basePrompt: 'v2' });
    const pid = m.proposal!.id;
    expect(m.proposal).toMatchObject({ version: 2, status: 'open' });
    // no confirmation yet: no version change
    expect(((await call('GET', `/agents/${a.id}/versions`)).json() as AgentPromptVersion[]).length).toBe(1);
    expect(((await call('GET', `/agents/${a.id}`)).json() as LibraryAgent).basePrompt).toBe('v1');

    expect((await call('POST', `/agents/${a.id}/setup-chat/proposals/${pid}/apply`)).statusCode).toBe(200);
    expect(((await call('GET', `/agents/${a.id}/versions`)).json() as AgentPromptVersion[]).length).toBe(2);
    expect((await call('POST', `/agents/${a.id}/setup-chat/proposals/${pid}/apply`)).statusCode).toBe(404);

    const m2 = await svc.propose(a.id, 'Noch einer', { basePrompt: 'v3' });
    expect((await call('POST', `/agents/${a.id}/setup-chat/proposals/${m2.proposal!.id}/discard`)).statusCode).toBe(200);
    expect(((await call('GET', `/agents/${a.id}/versions`)).json() as AgentPromptVersion[]).length).toBe(2);
    const state = (await call('GET', `/agents/${a.id}/setup-chat`)).json() as SetupChatState;
    expect(state.messages.map((x) => x.proposal?.status).filter(Boolean)).toEqual(['applied', 'discarded']);
    expect((await call('POST', `/agents/${a.id}/setup-chat/proposals/00000000-0000-4000-8000-000000000000/apply`)).statusCode).toBe(404);
    expect((await call('GET', '/agents/00000000-0000-4000-8000-000000000000/setup-chat')).statusCode).toBe(404);
  });
});
