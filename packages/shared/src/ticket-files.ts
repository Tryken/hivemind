/** HIVE-226: "## Dateien" section of a ticket: bullet list of paths or glob patterns. */
export function parseTicketFiles(description: string | null | undefined): string[] {
  const lines = (description ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Dateien\s*$/i.test(l.trim()));
  if (start < 0) return [];
  const out: string[] = [];
  for (const raw of lines.slice(start + 1)) {
    const l = raw.trim();
    if (/^#{1,6}\s/.test(l)) break;
    const m = /^[-*+]\s+(.+)$/.exec(l);
    if (!m) continue;
    const p = m[1]!.trim().replace(/^`+|`+$/g, '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
    if (p) out.push(p);
  }
  return out;
}

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Fixed part of a pattern up to the first wildcard, cut at the last slash. */
function prefixOf(p: string): string {
  const i = p.search(/[*?]/);
  return i < 0 ? p : p.slice(0, i);
}

/** Two entries touch the same files: equal, one is inside the other, or a glob matches the other. */
export function patternsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  const hasA = /[*?]/.test(a);
  const hasB = /[*?]/.test(b);
  if (!hasA && !hasB) return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  // a trailing `dir/*` covers the whole folder, also deeper levels
  if (hasA && !hasB) return globToRegExp(a).test(b) || globToRegExp(a.replace(/\*+$/, '**')).test(b);
  if (hasB && !hasA) return patternsOverlap(b, a);
  // two globs: overlap when one fixed prefix contains the other
  const pa = prefixOf(a);
  const pb = prefixOf(b);
  return pa.startsWith(pb) || pb.startsWith(pa);
}

export function fileListsOverlap(a: readonly string[], b: readonly string[]): boolean {
  return a.some((x) => b.some((y) => patternsOverlap(x, y)));
}
