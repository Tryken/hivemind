import { ticketKeysIn } from '@ab/shared';

/** Runs git with the given args and returns stdout. */
export type GitRun = (args: string[]) => string;

/**
 * HIVE-231: ticket keys per release tag from git. Tags are ordered by creation; for each tag the commit
 * messages since the previous tag are scanned (merge commits and branch names carry the key).
 * Squash merges or commits without key are missed, so callers mark the result as incomplete.
 */
export function tagGroups(git: GitRun, projectKey: string): { tag: string; keys: string[] }[] {
  const tags = git(['tag', '--list', 'v*', '--sort=creatordate'])
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  return tags.map((tag, i) => {
    const range = i === 0 ? tag : `${tags[i - 1]}..${tag}`;
    const text = git(['log', range, '--format=%s%n%b']);
    return { tag, keys: ticketKeysIn(text, projectKey) };
  });
}
