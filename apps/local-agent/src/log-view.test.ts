import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AppLog } from './app-log';
import { copyEntries, onlyErrors, openFolderCommand, readTailText, toEntries } from './log-view';

describe('log view', () => {
  it('filters only ERROR entries (with stack lines)', () => {
    const entries = toEntries(
      '2026-01-01T00:00:00Z INFO a\n2026-01-01T00:00:01Z ERROR b\n  at x\n2026-01-01T00:00:02Z WARN c\n',
    );
    expect(onlyErrors(entries)).toEqual(['2026-01-01T00:00:01Z ERROR b\n  at x']);
  });

  it('copies exactly the visible text', () => {
    const clip = { writeText: vi.fn() };
    copyEntries(['a', 'b'], clip);
    expect(clip.writeText).toHaveBeenCalledWith('a\nb');
  });

  it('builds the explorer command', () => {
    expect(openFolderCommand('win32', 'C:\\logs')).toEqual({ command: 'explorer.exe', args: ['C:\\logs'] });
    expect(openFolderCommand('darwin', '/l').command).toBe('open');
    expect(openFolderCommand('linux', '/l').command).toBe('xdg-open');
  });

  it('loads only the last lines of a 10 MB file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hive-log-'));
    const line = '2026-01-01T00:00:00Z INFO ' + 'x'.repeat(90) + '\n';
    const total = Math.ceil((10 * 1024 * 1024) / line.length);
    writeFileSync(join(dir, 'hivemind.log'), line.repeat(total) + '2026-01-01T00:00:00Z ERROR last\n');
    expect(readTailText(join(dir, 'hivemind.log')).length).toBeLessThan(200 * 1024);
    const view = new AppLog(dir).view(50);
    expect(view).toHaveLength(50);
    expect(view.at(-1)).toContain('ERROR last');
    expect(new AppLog(dir).view(50, true)).toEqual(['2026-01-01T00:00:00Z ERROR last']);
  });

  it('returns an empty view without a log file', () => {
    expect(new AppLog(mkdtempSync(join(tmpdir(), 'hive-log-'))).view()).toEqual([]);
  });
});
