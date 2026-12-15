import { Injectable } from '@nestjs/common';

/** Error with a plain German sentence; never carries the token, the raw response or a cause. */
export class GithubError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GithubError';
  }
}

export interface GithubResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: unknown;
}

const API = 'https://api.github.com';

/** HIVE-136: the only place that talks to api.github.com (always from the server). */
@Injectable()
export class GithubClient {
  /**
   * GET against the GitHub API. Throws GithubError for network failure, 401 and rate limit;
   * other statuses (403 on a probe, 404) are returned so callers can interpret them.
   */
  async get(path: string, token: string, extraHeaders?: Record<string, string>): Promise<GithubResponse> {
    return this.request('GET', path, token, undefined, extraHeaders);
  }

  /** HIVE-138: POST with a JSON body (workflow dispatch, re-run); same error mapping as `get`. */
  async post(path: string, token: string, body?: unknown): Promise<GithubResponse> {
    return this.request('POST', path, token, body);
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    token: string,
    payload?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<GithubResponse> {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'hivemind',
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GithubError('GitHub ist nicht erreichbar. Prüfe die Netzwerkverbindung des Servers und versuche es später erneut');
    }
    if (res.status === 401) {
      throw new GithubError('GitHub lehnt den Token ab (401). Er ist ungültig, abgelaufen oder wurde widerrufen');
    }
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    if (limited) {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      const when = reset > 0 ? new Date(reset * 1000).toISOString().slice(11, 16) + ' UTC' : 'später';
      throw new GithubError(`Das GitHub-Rate-Limit ist erreicht. Versuche es ab ${when} erneut`);
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, headers: res.headers, body };
  }
}
