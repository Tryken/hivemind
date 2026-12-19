import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_CONFIG, mergeAgentConfig } from '@ab/shared';
import { QueueService } from './queue.service';

/** HIVE-256: the run payload carries reference images for the designer only and notes missing ones */
function make(description: string, screens?: unknown) {
  const addComment = vi.fn(async () => undefined);
  const board = {
    ticketDetail: async () => ({
      ticket: { title: 'Board', description, tags: [], storyPoints: 3, type: 'story' },
      comments: [],
    }),
    consumeOnceGrants: vi.fn(),
    addComment,
  };
  const runs = {
    ticketKeyOf: async () => 'HIVE-1',
    configFor: async () => mergeAgentConfig(DEFAULT_AGENT_CONFIG, {}),
    lostRunIds: async () => new Set<string>(),
  };
  const q = new QueueService({} as never, () => 0, runs as never, {} as never, board as never, {} as never, {} as never, {} as never, {} as never, screens as never);
  const payload = (role: string) =>
    (q as unknown as { payload: (r: unknown, p: unknown, path: string) => Promise<{ images?: unknown[]; prompt: string }> }).payload(
      { id: 'r1', role, model: 'm' },
      { id: 'p1', name: 'P', projectDoc: '', agentConfig: {}, key: 'HIVE' },
      '/repo',
    );
  return { payload, addComment };
}

const img = { name: 'board', mediaType: 'image/png', data: 'AAAA' };

describe('HIVE-256 payload images', () => {
  it('designer gets the images of the listed pages', async () => {
    const forNames = vi.fn(async () => ({ images: [img], missing: [] as string[] }));
    const { payload, addComment } = make('Betroffene Seiten: board', { forNames });
    const p = await payload('designer');
    expect(p.images).toEqual([img]);
    expect(forNames).toHaveBeenCalledWith('p1', 'dev', ['board']);
    expect(addComment).not.toHaveBeenCalled();
    expect(p.prompt).not.toContain('# Screenshots');
  });
  it('a missing reference: no image, the comment and the prompt say so, the run goes on', async () => {
    const { payload, addComment } = make('Betroffene Seiten: board, fehlt', {
      forNames: async () => ({ images: [img], missing: ['fehlt'] }),
    });
    const p = await payload('designer');
    expect(p.images).toHaveLength(1);
    expect(addComment).toHaveBeenCalledWith('HIVE-1', { role: 'designer', name: 'Designer' }, expect.stringContaining('„fehlt“'));
    expect(p.prompt).toContain('# Screenshots');
    const none = make('Betroffene Seiten: fehlt', { forNames: async () => ({ images: [], missing: ['fehlt'] }) });
    expect((await none.payload('designer')).images).toBeUndefined();
  });
  it('never images for other roles or without the field or without the service', async () => {
    const forNames = vi.fn();
    expect((await make('Betroffene Seiten: board', { forNames }).payload('developer')).images).toBeUndefined();
    expect((await make('Betroffene Seiten: board', { forNames }).payload('consultant')).images).toBeUndefined();
    expect((await make('ohne', { forNames }).payload('designer')).images).toBeUndefined();
    expect((await make('Betroffene Seiten: board').payload('designer')).images).toBeUndefined();
    expect(forNames).not.toHaveBeenCalled();
  });
});
