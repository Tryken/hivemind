import type { UpdateCheckError } from '@ab/shared';
import { compareSemver, parseSemver } from './semver';

export type VersionCheck = { ok: true; version: string } | { ok: false; error: UpdateCheckError };

export interface VersionChecker {
  /** `includePrerelease`: a pre-release server (tag with "-", e.g. v0.1.0-dev.9) also updates to pre-releases */
  latest(includePrerelease?: boolean): Promise<VersionCheck>;
}

export const VERSION_CHECKER = Symbol('VERSION_CHECKER');

/**
 * Newest release of a public GitHub repo by version (not by date), drafts never; pre-releases only when asked.
 * GitHub's `releases/latest` ignores pre-releases, so the list is read instead. No token (60 requests/h per IP is plenty
 * for a manual check). Never throws; failures come back as a status without URL or response body.
 */
export class GithubVersionChecker implements VersionChecker {
  constructor(
    private readonly repo: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async latest(includePrerelease = false): Promise<VersionCheck> {
    let res: Response;
    try {
      res = await this.fetcher(`https://api.github.com/repos/${this.repo}/releases?per_page=50`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'hivemind-update-check' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { ok: false, error: 'network' };
    }
    if (res.status === 403 || res.status === 429) return { ok: false, error: 'rate_limit' };
    if (res.status === 404) return { ok: false, error: 'no_release' };
    if (!res.ok) return { ok: false, error: 'network' };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, error: 'invalid_response' };
    }
    if (!Array.isArray(body)) return { ok: false, error: 'invalid_response' };
    let best: string | null = null;
    for (const r of body as { tag_name?: unknown; draft?: unknown; prerelease?: unknown }[]) {
      if (r.draft === true || typeof r.tag_name !== 'string') continue;
      const parsed = parseSemver(r.tag_name);
      if (!parsed) continue;
      if ((r.prerelease === true || parsed.pre.length > 0) && !includePrerelease) continue;
      const version = r.tag_name.trim().replace(/^v/, '');
      if (best === null || compareSemver(version, best) === 1) best = version;
    }
    return best === null ? { ok: false, error: 'no_release' } : { ok: true, version: best };
  }
}
