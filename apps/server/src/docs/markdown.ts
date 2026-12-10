export interface Section {
  id: string;
  title: string;
  text: string;
  /** id of the enclosing heading, absent for top level */
  parentId?: string;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || 'abschnitt';

/** Splits markdown by headings into a tree of sections; ids are stable (`doc:<path>#<slug>`). */
export function splitMarkdown(path: string, content: string): Section[] {
  const out: Section[] = [];
  const stack: { level: number; id: string }[] = [];
  const seen = new Map<string, number>();
  let cur: Section | null = null;
  let fence = false;
  const flush = () => {
    if (cur) cur.text = cur.text.trim();
  };
  const fileTitle = path.split('/').pop()!.replace(/\.md$/i, '');
  const open = (level: number, title: string) => {
    flush();
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    const base = `doc:${path}#${slug(title)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = n ? `${base}-${n + 1}` : base;
    cur = { id, title, text: '', parentId: stack[stack.length - 1]?.id };
    out.push(cur);
    stack.push({ level, id });
  };
  for (const line of content.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fence = !fence;
    const m = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) open(m[1]!.length, m[2]!);
    else {
      if (!cur) open(0, fileTitle);
      cur!.text += `${line}\n`;
    }
  }
  flush();
  return out.filter((s) => s.text || out.some((o) => o.parentId === s.id));
}
