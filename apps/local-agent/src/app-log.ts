import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { onlyErrors, readTailText, toEntries, VIEW_LINES } from './log-view';

/** HIVE-155: app log (one line per event), rotating, at most FILES x FILE_BYTES = 10 MB in total. */
export const LOG_FILES = 5;
export const LOG_FILE_BYTES = 2 * 1024 * 1024;
const MAX_LINE = 4000;

const MASK = '***';
const PATTERNS: [RegExp, string][] = [
  [/sk-ant-[\w-]{6,}/g, MASK],
  [/(bearer\s+)[\w.~+/=-]{8,}/gi, `$1${MASK}`],
  [/(\/\/[^\s/:@]+:)[^\s/@]+@/g, `$1${MASK}@`],
  [/((?:token|passwort|password|passwd|secret|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, `$1${MASK}`],
  // no '/': file paths in stack traces (CI: /home/runner/work/…) must stay readable
  [/\b[A-Za-z0-9+_-]{40,}={0,2}/g, MASK],
];

/** Never let tokens or passwords reach the log. */
export function maskSecrets(text: string): string {
  return PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export function formatError(e: unknown): string {
  if (e instanceof Error) return e.stack ?? `${e.name}: ${e.message}`;
  return String(e);
}

export class AppLog {
  constructor(
    private readonly dir: string,
    private readonly files = LOG_FILES,
    private readonly maxBytes = LOG_FILE_BYTES,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get file(): string {
    return join(this.dir, 'hivemind.log');
  }

  private path(i: number): string {
    return i === 0 ? this.file : join(this.dir, `hivemind.${i}.log`);
  }

  /** Writes synchronously, so the last line survives a crash. Never throws. */
  write(level: LogLevel, message: string): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      const text = maskSecrets(message).replace(/\r?\n/g, '\n  ');
      const line = `${this.now().toISOString()} ${level} ${text.slice(0, MAX_LINE)}\n`;
      this.rotate(Buffer.byteLength(line));
      appendFileSync(this.file, line);
    } catch {
      // logging must never break the app
    }
  }

  info = (m: string) => this.write('INFO', m);
  warn = (m: string) => this.write('WARN', m);
  error = (m: string, e?: unknown) => this.write('ERROR', e === undefined ? m : `${m}: ${formatError(e)}`);

  private rotate(incoming: number): void {
    const size = existsSync(this.file) ? statSync(this.file).size : 0;
    if (size === 0 || size + incoming <= this.maxBytes) return;
    if (existsSync(this.path(this.files - 1))) unlinkSync(this.path(this.files - 1));
    for (let i = this.files - 2; i >= 0; i--) if (existsSync(this.path(i))) renameSync(this.path(i), this.path(i + 1));
  }

  /**
   * HIVE-155: entries after the one whose first line is `cursor` (null or rotated away: the last `max`),
   * at most `max`, oldest first. Used to send only new lines to the server.
   */
  since(cursor: string | null, max = 500): string[] {
    const all = this.entries();
    const idx = cursor ? all.map((e) => e.split('\n')[0]).lastIndexOf(cursor) : -1;
    return (idx >= 0 ? all.slice(idx + 1) : all).slice(-max);
  }

  /** Last `n` lines (entries with a stack trace count as one), oldest first. */
  tail(n: number, onlyErrors = false): string[] {
    const entries = this.entries();
    const list = onlyErrors ? entries.filter((l) => / (ERROR|WARN) /.test(l.slice(0, 40))) : entries;
    return list.slice(-n);
  }

  /** HIVE-203: last `n` entries for the log view; reads only the file ends, never the whole 10 MB. */
  view(n = VIEW_LINES, errorsOnly = false): string[] {
    let result: string[] = [];
    for (let i = 0; i < this.files; i++) {
      if (!existsSync(this.path(i))) continue;
      try {
        const e = toEntries(readTailText(this.path(i)));
        result = [...(errorsOnly ? onlyErrors(e) : e), ...result];
      } catch {
        continue;
      }
      if (result.length >= n) break;
    }
    return result.slice(-n);
  }

  private entries(): string[] {
    const entries: string[] = [];
    for (let i = this.files - 1; i >= 0; i--) {
      if (!existsSync(this.path(i))) continue;
      for (const l of readFileSync(this.path(i), 'utf8').split('\n')) {
        if (!l) continue;
        if (l.startsWith('  ') && entries.length) entries[entries.length - 1] += `\n${l}`;
        else entries.push(l);
      }
    }
    return entries;
  }
}
