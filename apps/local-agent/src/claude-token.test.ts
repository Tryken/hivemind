import { afterEach, describe, expect, it } from 'vitest';
import { clearClaudeToken, hasClaudeToken, setClaudeToken, withClaudeToken } from './claude-token';

afterEach(() => clearClaudeToken());

describe('claude token (memory only)', () => {
  it('leaves the env untouched without a token (login mode)', () => {
    const env = { PATH: 'x' };
    expect(withClaudeToken(env)).toBe(env);
    expect(hasClaudeToken()).toBe(false);
  });

  it('sets CLAUDE_CODE_OAUTH_TOKEN once the server pushed a token', () => {
    setClaudeToken('tok-123');
    expect(hasClaudeToken()).toBe(true);
    expect(withClaudeToken({ PATH: 'x' })).toEqual({ PATH: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'tok-123' });
  });

  it('drops the token on null, empty, invalid values and on clear', () => {
    setClaudeToken('tok-123');
    setClaudeToken(null);
    expect(hasClaudeToken()).toBe(false);
    setClaudeToken('tok-123');
    setClaudeToken('');
    expect(hasClaudeToken()).toBe(false);
    setClaudeToken('tok-123');
    setClaudeToken(42);
    expect(hasClaudeToken()).toBe(false);
    setClaudeToken('tok-123');
    clearClaudeToken();
    expect(withClaudeToken({})).toEqual({});
  });
});
