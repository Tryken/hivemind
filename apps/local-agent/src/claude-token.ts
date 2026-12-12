/**
 * HIVE-36: the central Claude token pushed by the server. Memory only: never written to settings.json,
 * machine-token.bin or logs. Dropped when the tunnel closes, so a revoked machine keeps nothing.
 */
let current: string | null = null;

export function setClaudeToken(value: unknown): void {
  current = typeof value === 'string' && value.length > 0 ? value : null;
}

export function clearClaudeToken(): void {
  current = null;
}

/** Whether a token is held (never its value). */
export const hasClaudeToken = (): boolean => current !== null;

/** Env for starting claude.exe: adds CLAUDE_CODE_OAUTH_TOKEN when a token is held, else leaves login mode untouched. */
export function withClaudeToken<E extends Record<string, string | undefined>>(env: E): E {
  return current ? { ...env, CLAUDE_CODE_OAUTH_TOKEN: current } : env;
}
