import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ api: vi.fn().mockResolvedValue({}) }));

import { api } from './client';
import { agentSetupApi } from './agentSetup';

describe('agentSetupApi (HIVE-215)', () => {
  beforeEach(() => vi.mocked(api).mockClear());

  it('ruft die Endpunkte auf', async () => {
    await agentSetupApi.agent('a');
    await agentSetupApi.chat('a');
    await agentSetupApi.send('a', 'hi');
    await agentSetupApi.apply('a', 'p');
    await agentSetupApi.discard('a', 'p');
    await agentSetupApi.versions('a');
    await agentSetupApi.restore('a', 2);
    expect(vi.mocked(api).mock.calls.map((c) => c[0])).toEqual([
      '/agents/a',
      '/agents/a/setup-chat',
      '/agents/a/setup-chat',
      '/agents/a/setup-chat/proposals/p/apply',
      '/agents/a/setup-chat/proposals/p/discard',
      '/agents/a/versions',
      '/agents/a/reset-prompt',
    ]);
  });
});
