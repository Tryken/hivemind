import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Notification, Project } from '@ab/shared';
import { createTestApp, signIn } from '../test-utils';
import { NotificationsService } from './notifications.service';
import { BoardService } from '../board/board.service';

describe('notifications and project settings', () => {
  let app: NestFastifyApplication;
  let cookies: Record<string, string>;

  beforeEach(async () => {
    app = await createTestApp();
    cookies = await signIn(app);
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Cozy', key: 'CBS' }, cookies });
    await app.inject({ method: 'POST', url: '/api/projects/CBS/tickets', payload: { title: 'Shop' }, cookies });
  });
  afterEach(() => app.close());

  it('lists notifications with ticket keys and marks them read', async () => {
    const svc = app.get(NotificationsService);
    const { ticket } = await app.get(BoardService).ticketByKey('CBS-1');
    const a = await svc.create('question', 'Consultant hat eine Frage', ticket.id);
    await svc.create('limit', 'Limit erreicht', null);
    expect(a).toMatchObject({ kind: 'question', ticketKey: 'CBS-1', projectKey: 'CBS', read: false });
    let list = (await app.inject({ method: 'GET', url: '/api/notifications', cookies })).json<Notification[]>();
    expect(list.map((n) => n.title)).toEqual(['Limit erreicht', 'Consultant hat eine Frage']);
    expect(list[0]!.ticketKey).toBeNull();
    await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: [a.id] }, cookies });
    list = (await app.inject({ method: 'GET', url: '/api/notifications', cookies })).json<Notification[]>();
    expect(list.find((n) => n.id === a.id)!.read).toBe(true);
    await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: [] }, cookies });
    expect(
      (await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: 'all' }, cookies }))
        .statusCode,
    ).toBe(204);
    list = (await app.inject({ method: 'GET', url: '/api/notifications', cookies })).json<Notification[]>();
    expect(list.every((n) => n.read)).toBe(true);
    expect(
      (await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: ['x'] }, cookies }))
        .statusCode,
    ).toBe(400);
  });

  it('updates project settings', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/projects/CBS',
      payload: { paused: true, maxParallelAgents: 2, repoPath: 'C:/Projekte/cozy' },
      cookies,
    });
    expect(res.json<Project>()).toMatchObject({
      paused: true,
      maxParallelAgents: 2,
      repoPath: 'C:/Projekte/cozy',
      machineId: null,
    });
    expect(
      (await app.inject({ method: 'PATCH', url: '/api/projects/CBS', payload: { maxParallelAgents: 99 }, cookies }))
        .statusCode,
    ).toBe(400);
    await app.inject({ method: 'PATCH', url: '/api/projects/CBS', payload: { projectDoc: '# Ziel' }, cookies });
    expect((await app.inject({ method: 'GET', url: '/api/projects/CBS/settings', cookies })).json()).toMatchObject({
      projectDoc: '# Ziel',
      key: 'CBS',
    });
  });
});
