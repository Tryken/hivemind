import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LineCounter, parseDocument, type Document } from 'yaml';
import type { ZodIssue } from 'zod';
import {
  AGENTS_FILE_MAX_BYTES,
  AGENTS_FILE_NAME,
  AgentConfigOverrideSchema,
  type AgentsFileState,
} from '@ab/shared';

/** HIVE-38: reads `agents.yaml` from the root of the repo before every run (never cached). The repo is not trusted. */
export interface AgentsFileFs {
  lstat: (path: string) => Promise<{ isFile(): boolean; isSymbolicLink(): boolean; size: number }>;
  readFile: (path: string) => Promise<string>;
}

const realFs: AgentsFileFs = { lstat, readFile: (p) => readFile(p, 'utf8') };

const TYPE_TEXT: Record<string, string> = {
  string: 'Text',
  number: 'Zahl',
  boolean: 'Wahrheitswert (true oder false)',
  array: 'Liste',
  object: 'Abschnitt',
  integer: 'ganze Zahl',
};

/** Problem in German, never with the value from the file (it could be a secret). */
export function problemOf(issue: ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.received === 'undefined'
        ? 'fehlt'
        : `muss ein Wert vom Typ ${TYPE_TEXT[issue.expected] ?? issue.expected} sein`;
    case 'too_small':
      return issue.type === 'string' ? 'darf nicht leer sein' : 'ist zu klein';
    case 'too_big':
      return issue.type === 'string' ? 'ist zu lang' : 'ist zu groß';
    default:
      return 'ist ungültig';
  }
}

const fieldName = (path: (string | number)[]): string => path.join('.');

/** Line of the node at `path`; falls back to the nearest parent that exists. */
export function lineOf(doc: Document.Parsed, lc: LineCounter, path: (string | number)[]): number {
  for (let n = path.length; n > 0; n--) {
    const range = (doc.getIn(path.slice(0, n), true) as { range?: [number, number, number] } | undefined)?.range;
    if (range) return lc.linePos(range[0]).line;
  }
  return lc.linePos((doc.contents as { range: [number, number, number] }).range[0]).line;
}

const where = (line: number) => `${AGENTS_FILE_NAME}, Zeile ${line}`;

/** Parses and validates the text of an agents.yaml with the shared override schema. */
export function parseAgentsFile(text: string): AgentsFileState {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false, uniqueKeys: true });
  const syntax = doc.errors[0];
  if (syntax) {
    const line = lc.linePos(syntax.pos[0]).line;
    return { status: 'invalid', error: `${where(line)}: Die Datei ist kein gültiges YAML (${syntaxProblem(syntax.code)}).` };
  }
  let data: unknown;
  try {
    data = doc.toJS({ maxAliasCount: 20 }); // aliases can blow up ("billion laughs")
  } catch {
    return { status: 'invalid', error: `${AGENTS_FILE_NAME}: Die Datei enthält zu viele Verweise (Aliase).` };
  }
  if (data === null || data === undefined) return { status: 'ok', config: {} }; // empty file = nothing to override
  if (typeof data !== 'object' || Array.isArray(data))
    return { status: 'invalid', error: `${where(1)}: Die Datei muss Abschnitte wie „developer“ oder „baseBranch“ enthalten.` };
  const parsed = AgentConfigOverrideSchema.safeParse(data);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => {
      return `${where(lineOf(doc, lc, i.path))}: Feld „${fieldName(i.path)}“ ${problemOf(i)}`;
    });
    return { status: 'invalid', error: issues.join('\n') };
  }
  return { status: 'ok', config: parsed.data };
}

function syntaxProblem(code: string): string {
  if (code === 'DUPLICATE_KEY') return 'ein Schlüssel kommt doppelt vor';
  if (code === 'BAD_INDENT') return 'falsche Einrückung';
  return 'Syntaxfehler';
}

/** Reads `<repoPath>/agents.yaml`. Missing = ok for the run; too big, a link or unreadable = invalid. */
export async function readAgentsFile(repoPath: string, fs: AgentsFileFs = realFs): Promise<AgentsFileState> {
  const path = join(repoPath, AGENTS_FILE_NAME);
  let stat: Awaited<ReturnType<AgentsFileFs['lstat']>>;
  try {
    stat = await fs.lstat(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid', error: `${AGENTS_FILE_NAME}: Die Datei ist nicht lesbar.` };
  }
  // a link could point outside the repo
  if (stat.isSymbolicLink() || !stat.isFile())
    return { status: 'invalid', error: `${AGENTS_FILE_NAME}: Die Datei muss eine normale Datei im Repo sein, kein Link.` };
  if (stat.size > AGENTS_FILE_MAX_BYTES)
    return { status: 'invalid', error: `${AGENTS_FILE_NAME}: Die Datei ist größer als ${AGENTS_FILE_MAX_BYTES / 1024} KB.` };
  try {
    return parseAgentsFile(await fs.readFile(path));
  } catch {
    return { status: 'invalid', error: `${AGENTS_FILE_NAME}: Die Datei ist nicht lesbar.` };
  }
}
