import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENTS_FILE_MAX_BYTES } from '@ab/shared';
import { LineCounter, parseDocument } from 'yaml';
import { lineOf, parseAgentsFile, problemOf, readAgentsFile, type AgentsFileFs } from './agents-file';

const fsWith = (over: Partial<AgentsFileFs> & { size?: number; link?: boolean; file?: boolean }, text = ''): AgentsFileFs => ({
  lstat: async () => ({
    isFile: () => over.file ?? true,
    isSymbolicLink: () => over.link ?? false,
    size: over.size ?? text.length,
  }),
  readFile: async () => text,
  ...over,
});

describe('parseAgentsFile', () => {
  it('accepts a valid file and returns the override', () => {
    const r = parseAgentsFile('baseBranch: main\ndeveloper:\n  model: opus\n  tools: [Read, Edit]\n  commands:\n    - pnpm test\n');
    expect(r).toEqual({
      status: 'ok',
      config: { baseBranch: 'main', developer: { model: 'opus', tools: ['Read', 'Edit'], commands: ['pnpm test'] } },
    });
  });

  it('treats an empty file as no override', () => {
    expect(parseAgentsFile('')).toEqual({ status: 'ok', config: {} });
    expect(parseAgentsFile('# nur Kommentar\n')).toEqual({ status: 'ok', config: {} });
  });

  it('ignores unknown keys', () => {
    expect(parseAgentsFile('foo: 1\n')).toEqual({ status: 'ok', config: {} });
  });

  it('names file, line and field for a wrong type', () => {
    const r = parseAgentsFile('baseBranch: main\ndeveloper:\n  maxTurns: viele\n');
    expect(r.status).toBe('invalid');
    expect(r.error).toBe('agents.yaml, Zeile 3: Feld „developer.maxTurns“ muss ein Wert vom Typ Zahl sein');
  });

  it('describes a missing/empty/too long/too small value without the value itself', () => {
    const r = parseAgentsFile('developer:\n  model: ""\n  prompt: "' + 'x'.repeat(4001) + '"\n  maxTurns: 0\n  maxTokensPerTicket: -5\n');
    expect(r.error).toContain('Zeile 2: Feld „developer.model“ darf nicht leer sein');
    expect(r.error).toContain('Feld „developer.prompt“ ist zu lang');
    expect(r.error).toContain('Feld „developer.maxTurns“ ist zu klein');
    expect(r.error).not.toContain('xxxx');
  });

  it('reports too big numbers and other problems', () => {
    const r = parseAgentsFile('developer:\n  maxTurns: 9999\n  maxTokensPerTicket: 1.5\n');
    expect(r.error).toContain('Feld „developer.maxTurns“ ist zu groß');
    expect(r.error).toContain('Feld „developer.maxTokensPerTicket“ muss ein Wert vom Typ ganze Zahl sein');
  });

  it('says "fehlt" for a missing value and falls back for unknown problems', () => {
    // the override schema is partial, so a missing value cannot come from the file today; the wording is ready for it
    const base = { path: ['developer', 'model'], message: '' };
    expect(problemOf({ ...base, code: 'invalid_type', expected: 'string', received: 'undefined' })).toBe('fehlt');
    expect(problemOf({ ...base, code: 'invalid_type', expected: 'bigint', received: 'string' })).toBe('muss ein Wert vom Typ bigint sein');
    expect(problemOf({ ...base, code: 'custom' })).toBe('ist ungültig');
    expect(parseAgentsFile('developer:\n  model: null\n').error).toContain('muss ein Wert vom Typ Text sein');
  });

  it('falls back to the start of the file for a path without any node', () => {
    const lc = new LineCounter();
    const doc = parseDocument('\n\nbaseBranch: a\n', { lineCounter: lc });
    expect(lineOf(doc, lc, ['developer', 'model'])).toBe(3);
  });

  it('uses the parent line when the field has no node', () => {
    const r = parseAgentsFile('developer: 5\n');
    expect(r.error).toBe('agents.yaml, Zeile 1: Feld „developer“ muss ein Wert vom Typ Abschnitt sein');
  });

  it('limits the number of reported problems', () => {
    const lines = ['orchestrator', 'consultant', 'developer', 'reviewer', 'designer'].flatMap((r) => [`${r}:`, '  maxTurns: x', '  model: 5']);
    expect((parseAgentsFile(lines.join('\n')).error ?? '').split('\n')).toHaveLength(5);
  });

  it('rejects broken YAML with the line', () => {
    const r = parseAgentsFile('developer:\n  model: [opus\n');
    expect(r.status).toBe('invalid');
    expect(r.error).toMatch(/^agents\.yaml, Zeile \d+: Die Datei ist kein gültiges YAML \((falsche Einrückung|Syntaxfehler)\)\.$/);
  });

  it('rejects duplicate keys', () => {
    const r = parseAgentsFile('baseBranch: a\nbaseBranch: b\n');
    expect(r.error).toContain('ein Schlüssel kommt doppelt vor');
  });

  it('names a bad indent and a generic syntax error', () => {
    expect(parseAgentsFile('developer:\n    model: a\n  prompt: b\n').error).toContain('falsche Einrückung');
    expect(parseAgentsFile('a: @b\n').error).toContain('Syntaxfehler');
  });

  it('rejects a file that is no mapping', () => {
    expect(parseAgentsFile('- a\n- b\n').error).toContain('muss Abschnitte');
    expect(parseAgentsFile('hallo\n').status).toBe('invalid');
  });

  it('rejects alias bombs', () => {
    const lines = ['a: &a [x,x,x,x,x,x,x,x,x,x]'];
    let prev = 'a';
    for (let i = 0; i < 12; i++) {
      const name = `b${i}`;
      lines.push(`${name}: &${name} [${Array(10).fill(`*${prev}`).join(',')}]`);
      prev = name;
    }
    expect(parseAgentsFile(lines.join('\n') + '\n').error).toContain('zu viele Verweise');
  });

  it('never executes anything: a command stays text inside the schema', () => {
    const r = parseAgentsFile('developer:\n  commands: ["rm -rf /"]\n');
    expect(r).toEqual({ status: 'ok', config: { developer: { commands: ['rm -rf /'] } } });
  });
});

describe('readAgentsFile', () => {
  it('reports a missing file as missing', async () => {
    const r = await readAgentsFile('/repo', { lstat: async () => Promise.reject(Object.assign(new Error('x'), { code: 'ENOENT' })), readFile: async () => '' });
    expect(r).toEqual({ status: 'missing' });
  });

  it('reports other stat errors as unreadable', async () => {
    const r = await readAgentsFile('/repo', { lstat: async () => Promise.reject(Object.assign(new Error('x'), { code: 'EACCES' })), readFile: async () => '' });
    expect(r).toEqual({ status: 'invalid', error: 'agents.yaml: Die Datei ist nicht lesbar.' });
  });

  it('rejects links and non-files', async () => {
    expect((await readAgentsFile('/repo', fsWith({ link: true }))).error).toContain('kein Link');
    expect((await readAgentsFile('/repo', fsWith({ file: false }))).error).toContain('kein Link');
  });

  it('rejects files over the size limit without reading them', async () => {
    let read = false;
    const r = await readAgentsFile('/repo', fsWith({ size: AGENTS_FILE_MAX_BYTES + 1, readFile: async () => ((read = true), '') }));
    expect(r.error).toContain('größer als 64 KB');
    expect(read).toBe(false);
  });

  it('reports a read error', async () => {
    const r = await readAgentsFile('/repo', fsWith({ readFile: async () => Promise.reject(new Error('boom C:\\secret')) }));
    expect(r).toEqual({ status: 'invalid', error: 'agents.yaml: Die Datei ist nicht lesbar.' });
  });

  it('reads the root file fresh every time (no cache)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agents-file-'));
    try {
      expect(await readAgentsFile(dir)).toEqual({ status: 'missing' });
      await writeFile(join(dir, 'agents.yaml'), 'baseBranch: a\n');
      expect(await readAgentsFile(dir)).toEqual({ status: 'ok', config: { baseBranch: 'a' } });
      await writeFile(join(dir, 'agents.yaml'), 'baseBranch: b\n');
      expect(await readAgentsFile(dir)).toEqual({ status: 'ok', config: { baseBranch: 'b' } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
