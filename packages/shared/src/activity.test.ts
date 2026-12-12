import { describe, expect, it, vi } from 'vitest';
import { describeToolResult, describeToolUse, isEnvFile, maskSecrets, relativePath, stepOf, clip } from './activity';
import { ActivityRecorder, codegraphStatusLine, PROGRESS_INTERVAL_MS } from './runner';

const ROOT = 'C:\\dev\\.hivemind-worktrees\\hivemind\\HIVE-1-x';

describe('activity log helpers', () => {
  it('masks credentials', () => {
    const raw = [
      'hm_mt_' + 'a'.repeat(43),
      'sk-ant-oat01-abc_DEF',
      'ghp_' + 'x'.repeat(36),
      'github_pat_' + 'y'.repeat(30),
      'Authorization: Bearer abcdefgh12345',
      'PASSWORD=geheim123',
      'api_key: "s3cr3t"',
      '-----BEGIN RSA PRIVATE KEY-----\nAAA\n-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const masked = maskSecrets(raw);
    for (const secret of ['aaaaaaaa', 'abc_DEF', 'xxxxxxxx', 'yyyyyyyy', 'abcdefgh12345', 'geheim123', 's3cr3t', 'AAA'])
      expect(masked).not.toContain(secret);
    expect(masked).toContain('Bearer •••');
    expect(maskSecrets('nichts Geheimes')).toBe('nichts Geheimes');
    expect(clip('x'.repeat(5000)).length).toBe(4000);
  });

  it('shows paths relative to the work folder', () => {
    expect(relativePath(`${ROOT}\\apps\\a.ts`, ROOT)).toBe('apps/a.ts');
    expect(relativePath('/elsewhere/b.ts', ROOT)).toBe('/elsewhere/b.ts');
    expect(relativePath(undefined, '')).toBe('');
    expect(isEnvFile('apps/server/.env')).toBe(true);
    expect(isEnvFile('.env.local')).toBe(true);
    expect(isEnvFile('.npmrc')).toBe(true);
    expect(isEnvFile('src/env.ts')).toBe(false);
  });

  it('describes every kind of tool call', () => {
    const d = (name: string, input: Record<string, unknown>) => describeToolUse(name, input, ROOT);
    expect(d('Read', { file_path: `${ROOT}\\a.ts` })).toEqual({ kind: 'read', summary: 'liest a.ts' });
    expect(d('Read', { file_path: 'a.ts', offset: 10, limit: 20 }).summary).toBe('liest a.ts (ab Zeile 10, 20)');
    expect(d('Read', { file_path: 'a.ts', offset: 5 }).summary).toBe('liest a.ts (ab Zeile 5, bis Ende)');
    expect(d('Glob', { pattern: '**/*.ts' }).summary).toBe('sucht Dateien **/*.ts');
    expect(d('Glob', { pattern: '*.ts', path: 'src' }).summary).toBe('sucht Dateien *.ts in src');
    expect(d('Grep', { pattern: 'decide' })).toEqual({ kind: 'search', summary: 'sucht „decide“' });
    expect(d('Grep', { pattern: 'x', path: 'apps' }).summary).toBe('sucht „x“ in apps');
    expect(d('Edit', { file_path: 'a.ts', old_string: 'a\nb', new_string: 'c' })).toEqual({
      kind: 'write',
      summary: 'ändert a.ts',
      detail: '- a\n- b\n+ c',
    });
    expect(d('MultiEdit', { file_path: 'a.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] }).detail).toBe('- a\n+ b\n…\n- c\n+ d');
    expect(d('Edit', { file_path: '.env', old_string: 'A=1', new_string: 'A=2' }).detail).toBe('(verborgen)');
    expect(d('Write', { file_path: 'b.ts', content: 'export {}' })).toEqual({ kind: 'write', summary: 'schreibt b.ts', detail: 'export {}' });
    expect(d('Write', { file_path: '.env', content: 'X=1' }).detail).toBe('(verborgen)');
    expect(d('NotebookEdit', { notebook_path: 'n.ipynb' }).summary).toBe('ändert Notebook n.ipynb');
    expect(d('Bash', { command: 'pnpm test', description: 'Tests' })).toEqual({ kind: 'command', summary: '$ pnpm test', detail: 'Tests' });
    expect(d('Bash', { command: 'git status' }).detail).toBeUndefined();
    expect(d('mcp__board__comment', { runId: 'r', body: 'Fertig' })).toMatchObject({ kind: 'board', summary: 'Board: comment: Fertig' });
    expect(d('mcp__board__move_status', { runId: 'r', column: 'Bereit zum Testen' }).summary).toBe('Board: move_status → Bereit zum Testen');
    expect(d('mcp__board__ask_user', { runId: 'r', title: 'Wie?' }).summary).toBe('Board: ask_user: Wie?');
    const attach = d('mcp__board__attach_file', { runId: 'r', fileName: 'a.png', dataBase64: 'AAAA' });
    expect(attach.detail).not.toContain('AAAA');
    expect(d('mcp__board__get_ticket', { runId: 'r' }).summary).toBe('Board: get_ticket');
    expect(d('mcp__codegraph__codegraph_explore', { query: 'decide' })).toMatchObject({ kind: 'search', summary: 'CodeGraph: explore decide' });
    expect(d('mcp__codegraph__codegraph_status', {}).summary).toBe('CodeGraph: status');
    expect(d('mcp__x', {}).summary).toBe('x:');
    expect(d('WebFetch', { url: 'https://x' })).toMatchObject({ kind: 'system', summary: 'WebFetch' });
  });

  it('describes tool results, hides env contents and cuts long output', () => {
    expect(describeToolResult([{ type: 'text', text: 'ok' }], false, false)).toEqual({ summary: 'ok' });
    const long = Array.from({ length: 80 }, (_, i) => `zeile ${i}`).join('\n');
    const r = describeToolResult(long, false, false);
    expect(r.summary).toBe('zeile 0');
    expect(r.detail).toContain('… (20 weitere Zeilen)');
    expect(describeToolResult([{ type: 'image' }, { type: 'text', text: '\nx' }], false, false).summary).toBe('[Bild]');
    expect(describeToolResult('', true, false).summary).toBe('Fehler');
    expect(describeToolResult(undefined, false, false).summary).toBe('ok');
    expect(describeToolResult('A=1', false, true)).toEqual({ summary: '(Inhalt verborgen)' });
    expect(describeToolResult([{ type: 'other' }], false, false).summary).toBe('ok');
    expect(describeToolResult({ a: 1 }, false, false).summary).toBe('{"a":1}');
    expect(stepOf('text', 'egal')).toBe('denkt nach');
    expect(stepOf('read', 'liest a.ts')).toBe('liest a.ts');
  });
});

describe('ActivityRecorder codegraph count (HIVE-53)', () => {
  it('counts CodeGraph tool calls and reports them', async () => {
    const send = vi.fn(async () => undefined);
    const rec = new ActivityRecorder('run1', ROOT, send, () => 0);
    rec.feed({ type: 'assistant', message: { id: 'a', content: [{ type: 'tool_use', id: 't1', name: 'mcp__codegraph__codegraph_explore', input: { query: 'x' } }] } });
    rec.feed({ type: 'assistant', message: { id: 'b', content: [{ type: 'tool_use', id: 't2', name: 'Grep', input: { pattern: 'x' } }] } });
    await rec.flush(true);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ codegraphCalls: 1 }));
  });

  it('writes the status line', () => {
    expect(codegraphStatusLine({ ok: false, warning: 'Binary fehlt' })).toBe('CodeGraph nicht verfügbar: Binary fehlt');
    const srv = { type: 'stdio' as const, command: 'c', args: [], cwd: '/' };
    expect(codegraphStatusLine({ ok: true, server: srv })).toBe('CodeGraph bereit');
    const line = codegraphStatusLine({ ok: true, server: srv, indexedAt: '2026-12-11T10:00:00Z', note: 'sync fehlgeschlagen' });
    expect(line).toMatch(/^CodeGraph bereit \(Index vom .+\) · sync fehlgeschlagen$/);
  });
});

describe('ActivityRecorder', () => {
  it('turns the SDK stream into log lines, live numbers and throttled progress reports', async () => {
    let t = 0;
    const send = vi.fn(async () => undefined);
    const rec = new ActivityRecorder('run1', ROOT, send, () => t);
    rec.system('Lauf gestartet');
    await rec.flush(true);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ runId: 'run1', step: 'Lauf gestartet', turns: 0 }));

    const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5000, cache_creation_input_tokens: 10 };
    rec.feed({ type: 'assistant', message: { id: 'm1', usage: { ...usage, output_tokens: 1 }, content: [{ type: 'text', text: 'Ich schaue mir das an.' }] } });
    // the same API message again (next content block): counted once, with its latest numbers
    rec.feed({
      type: 'assistant',
      message: { id: 'm1', usage: { ...usage, output_tokens: 20 }, content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: `${ROOT}\\.env` } }] },
    });
    rec.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'SECRET=1' }] } });
    rec.feed({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'pnpm test' } }, { type: 'text', text: '  ' }] } });
    rec.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: 'boom' }, { type: 'text' }] } });
    rec.feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'unknown', content: 'x' }] } });
    rec.feed({ type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: `Zeile 1\nZeile 2` }] } });
    rec.feed({ type: 'assistant' });
    rec.feed({ type: 'system' });
    rec.denied('Bash', { command: 'rm -rf /' }, 'Befehl nicht freigegeben');

    t = 100; // too soon: nothing sent
    await rec.flush();
    expect(send).toHaveBeenCalledTimes(1);
    t = PROGRESS_INTERVAL_MS + 200;
    await rec.flush();
    expect(send).toHaveBeenCalledTimes(2);
    const p = (send.mock.calls[1] as unknown as [{ usage: object; turns: number; step: string; entries: { kind: string; summary: string; detail?: string; ok?: boolean; tool?: string }[] }])[0];
    expect(p.usage).toEqual({ inputTokens: 100, outputTokens: 20, cacheTokens: 5010 });
    expect(p.turns).toBe(1); // only m1 reported usage
    expect(p.step).toBe('denkt nach');
    expect(p.entries.map((e) => [e.kind, e.summary])).toEqual([
      ['text', 'Ich schaue mir das an.'],
      ['read', 'liest .env'],
      ['result', '(Inhalt verborgen)'],
      ['command', '$ pnpm test'],
      ['result', 'boom'],
      ['result', 'x'],
      ['text', 'Zeile 1'],
      ['denied', 'abgelehnt: $ rm -rf /'],
    ]);
    expect(p.entries[4]).toMatchObject({ ok: false, tool: 'Bash' });
    expect(p.entries[6]!.detail).toBe('Zeile 1\nZeile 2');
    expect(p.entries[7]).toMatchObject({ ok: false, detail: 'Befehl nicht freigegeben' });

    // a failing send never breaks the run
    send.mockRejectedValueOnce(new Error('offline'));
    await expect(rec.flush(true)).resolves.toBeUndefined();
  });
});
