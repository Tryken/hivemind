import { describe, expect, it } from 'vitest';
import { ClientRegistrationSchema, isAllowedRedirect, redirectMatches } from './oauth';

describe('oauth redirects', () => {
  it('allows https and loopback, nothing else', () => {
    expect(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(isAllowedRedirect('http://localhost:3118/callback')).toBe(true);
    expect(isAllowedRedirect('http://127.0.0.1/callback')).toBe(true);
    expect(isAllowedRedirect('http://evil.example/cb')).toBe(false);
    expect(isAllowedRedirect('https://claude.ai/cb#frag')).toBe(false);
    expect(isAllowedRedirect('javascript:alert(1)')).toBe(false);
    expect(isAllowedRedirect('not a url')).toBe(false);
  });

  it('matches loopback on any port, everything else exactly', () => {
    expect(redirectMatches('https://claude.ai/cb', 'https://claude.ai/cb')).toBe(true);
    expect(redirectMatches('https://claude.ai/cb', 'https://claude.ai/cb2')).toBe(false);
    expect(redirectMatches('http://localhost/callback', 'http://localhost:5555/callback')).toBe(true);
    expect(redirectMatches('http://127.0.0.1/callback', 'http://127.0.0.1:1/callback')).toBe(true);
    expect(redirectMatches('http://localhost/callback', 'http://127.0.0.1:1/callback')).toBe(false);
    expect(redirectMatches('http://localhost/callback', 'http://localhost:1/other')).toBe(false);
    expect(redirectMatches('https://a.example/cb', 'https://a.example:444/cb')).toBe(false);
    expect(redirectMatches('http://localhost/cb', 'nope')).toBe(false);
  });

  it('validates registrations', () => {
    expect(ClientRegistrationSchema.safeParse({ redirect_uris: [] }).success).toBe(false);
    expect(ClientRegistrationSchema.safeParse({ redirect_uris: ['https://x.example/cb'] }).success).toBe(true);
  });
});
