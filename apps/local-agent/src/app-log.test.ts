import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppLog, LOG_FILE_BYTES, LOG_FILES, maskSecrets } from './app-log';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hm-log-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('maskSecrets', () => {
  it('masks tokens, bearer headers, passwords and URL credentials', () => {
    const out = maskSecrets(
      'sk-ant-oat01-abcdef123456 Bearer abcdefghijkl123 password=hunter2 token: "xyz123" https://u:pw@host/x ' +
        'a'.repeat(50),
    );
    for (const s of ['abcdef123456', 'abcdefghijkl123', 'hunter2', 'xyz123', ':pw@', 'a'.repeat(50)]) expect(out).not.toContain(s);
    expect(out).toContain('***');
  });
  it('keeps long file paths of stack traces readable', () => {
    const path = '/home/runner/work/hivemind/hivemind/apps/local-agent/src/app-log.test.ts:33:15';
    expect(maskSecrets(`at Object.<anonymous> (${path})`)).toContain(path);
  });
  it('keeps normal text', () => {
    expect(maskSecrets('Lauf HIVE-1 developer done 12s')).toBe('Lauf HIVE-1 developer done 12s');
  });
});

describe('AppLog', () => {
  it('writes timestamped lines with stack traces and masks secrets', () => {
    const log = new AppLog(tmp());
    log.info('Start token=abc12345');
    log.error('Absturz', new Error('kaputt'));
    const lines = log.tail(10);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT.* INFO Start token=\*\*\*$/);
    expect(lines[1]).toContain('Error: kaputt');
    expect(lines[1]).toContain('app-log.test');
    expect(log.tail(10, true)).toHaveLength(1);
  });

  it('since() returns only entries after the cursor (first line), or the last max without a match', () => {
    const log = new AppLog(tmp());
    for (let i = 0; i < 5; i++) log.info(`e${i}`);
    log.error('boom', new Error('x'));
    const all = log.since(null);
    expect(all).toHaveLength(6);
    expect(log.since(all[2]!.split('\n')[0]!)).toEqual(all.slice(3));
    expect(log.since(all[5]!.split('\n')[0]!)).toEqual([]);
    expect(log.since('gibt es nicht', 2)).toEqual(all.slice(-2));
  });

  it('keeps the total size within 10 MB', () => {
    const dir = tmp();
    const log = new AppLog(dir, LOG_FILES, 1000);
    for (let i = 0; i < 200; i++) log.info(`zeile ${i} ${'x'.repeat(100)}`);
    const files = readdirSync(dir);
    expect(files.length).toBeLessThanOrEqual(LOG_FILES);
    const total = files.reduce((s, f) => s + statSync(join(dir, f)).size, 0);
    expect(total).toBeLessThanOrEqual(LOG_FILES * 1000);
    expect(log.tail(1)[0]).toContain('zeile 199');
    expect(LOG_FILES * LOG_FILE_BYTES).toBeLessThanOrEqual(10 * 1024 * 1024);
  });
});
