// Next release tag from the existing v* tags (used by the manual "Release" run).
//   dev:   v0.1.0-dev.12 → v0.1.0-dev.13 · v0.1.0 → v0.1.1-dev.1
//   patch: v0.1.0-dev.12 → v0.1.0 (pre-release becomes final) · v0.1.0 → v0.1.1
//   minor: → v0.2.0 · major: → v1.0.0
// Usage: node next-version.mjs <dev|patch|minor|major> [tags…]   prints the tag
const RE = /^v(\d+)\.(\d+)\.(\d+)(?:-dev\.(\d+))?$/;

export function parse(tag) {
  const m = RE.exec(tag.trim());
  return m ? { core: [+m[1], +m[2], +m[3]], dev: m[4] === undefined ? null : +m[4] } : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i];
  if (a.dev === b.dev) return 0;
  if (a.dev === null) return 1; // release beats its pre-releases
  if (b.dev === null) return -1;
  return a.dev - b.dev;
}

export function nextVersion(bump, tags) {
  const versions = tags.map(parse).filter(Boolean).sort(compare);
  const top = versions.at(-1) ?? { core: [0, 0, 0], dev: null };
  const [x, y, z] = top.core;
  const fmt = (c, dev = null) => `v${c.join('.')}${dev === null ? '' : `-dev.${dev}`}`;
  switch (bump) {
    case 'dev':
      return top.dev === null ? fmt([x, y, z + 1], 1) : fmt([x, y, z], top.dev + 1);
    case 'patch':
      return top.dev === null ? fmt([x, y, z + 1]) : fmt([x, y, z]);
    case 'minor':
      return fmt([x, y + 1, 0]);
    case 'major':
      return fmt([x + 1, 0, 0]);
    default:
      throw new Error(`Unbekannte Art: ${bump} (dev, patch, minor, major)`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [bump, ...tags] = process.argv.slice(2);
  process.stdout.write(nextVersion(bump, tags));
}
