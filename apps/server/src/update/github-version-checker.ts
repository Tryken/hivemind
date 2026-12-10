import type { UpdateCheckError } from '@ab/shared';
import { parseSemver } from './semver';

export type VersionCheck = { ok: true; version: string } | { ok: false; error: UpdateCheckError };

export interface VersionChecker {
  latest(): Promise<VersionCheck>;
}

export const VERSION_CHECKER = Symbol('VERSION_CHECKER');

/**
 * Latest release (`releases/latest`) of a public GitHub repo. No token (60 requests/h per IP is plenty
 * for a manual check). Never throws; failures come back as a status without URL or response body.
 */
export class GithubVersionChecker implements VersionChecker {
  constructor(
    private readonly repo: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async latest(): Promise<VersionCheck> {
    let res: Response;
    try {
      res = await this.fetcher(`https://api.github.com/repos/${this.repo}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'hivemind-update-check' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { ok: false, error: 'network' };
    }
    if (res.status === 403 || res.status === 429) return { ok: false, error: 'rate_limit' };
    if (res.status === 404) return { ok: false, error: 'no_release' };
    if (!res.ok) return { ok: false, error: 'network' };
    try {
      const body = (await res.json()) as { tag_name?: unknown };
      const tag = typeof body.tag_name === 'string' ? body.tag_name : '';
      const parsed = parseSemver(tag);
      if (!parsed) return { ok: false, error: 'invalid_response' };
      return { ok: true, version: tag.trim().replace(/^v/, '') };
    } catch {
      return { ok: false, error: 'invalid_response' };
    }
  }
}
