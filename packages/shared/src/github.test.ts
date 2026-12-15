import { describe, expect, it } from 'vitest';
import {
  CiStatusOutputSchema,
  GithubAccountSchema,
  GithubProjectLinkSchema,
  RunWorkflowOutputSchema,
} from './github';

const hasToken = (keys: string[]) => keys.some((k) => /^token(enc)?$/i.test(k));

describe('github contracts', () => {
  it('response schemas have no token field', () => {
    for (const s of [GithubAccountSchema, CiStatusOutputSchema, RunWorkflowOutputSchema, GithubProjectLinkSchema]) {
      expect(hasToken(Object.keys(s.shape))).toBe(false);
    }
  });

  it('strips a token from an account response', () => {
    const parsed = GithubAccountSchema.parse({
      id: '3f1c7b1e-5a52-4c7e-9a3a-0d6f5d1b2c11',
      label: 'x',
      login: 'octo',
      tokenTail: 'abcd',
      checkStatus: 'ok',
      checkedAt: null,
      tokenExpiresAt: '2027-06-30T00:00:00.000Z',
      token: 'secret',
    });
    expect(parsed).not.toHaveProperty('token');
    expect(parsed.tokenExpiresAt).toBe('2027-06-30T00:00:00.000Z');
    const noExpiry = GithubAccountSchema.parse({ ...parsed, tokenExpiresAt: null });
    expect(noExpiry.tokenExpiresAt).toBeNull();
  });

  it('validates repo format', () => {
    expect(GithubProjectLinkSchema.safeParse({ githubAccountId: null, githubRepo: 'a/b', githubBaseBranch: 'main' }).success).toBe(true);
    expect(GithubProjectLinkSchema.safeParse({ githubAccountId: null, githubRepo: 'nope', githubBaseBranch: null }).success).toBe(false);
  });
});
