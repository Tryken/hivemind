import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/** HIVE-203: helpers for the log view in the settings window. */
export const VIEW_LINES = 200;
const CHUNK_BYTES = 128 * 1024;

/** Reads at most `maxBytes` from the end of a file; a cut first line is dropped. Never reads the whole file. */
export function readTailText(file: string, maxBytes = CHUNK_BYTES): string {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString('utf8');
    if (start === 0) return text;
    const nl = text.indexOf('\n');
    return nl < 0 ? '' : text.slice(nl + 1);
  } finally {
    closeSync(fd);
  }
}

/** Groups continuation lines (stack traces, indented) with their entry. */
export function toEntries(text: string): string[] {
  const entries: string[] = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    if (l.startsWith('  ') && entries.length) entries[entries.length - 1] += `\n${l}`;
    else entries.push(l);
  }
  return entries;
}

/** Only entries with level ERROR (`<iso> ERROR message`). */
export function onlyErrors(entries: string[]): string[] {
  return entries.filter((e) => / ERROR /.test(e.slice(0, 40)));
}

/** Command that opens a folder in the file manager of the platform. */
export function openFolderCommand(platform: string, dir: string): { command: string; args: string[] } {
  if (platform === 'win32') return { command: 'explorer.exe', args: [dir] };
  if (platform === 'darwin') return { command: 'open', args: [dir] };
  return { command: 'xdg-open', args: [dir] };
}

/** Text to copy: exactly the visible entries. */
export function visibleText(entries: string[]): string {
  return entries.join('\n');
}

export function copyEntries(entries: string[], clipboard: { writeText: (t: string) => void }): void {
  clipboard.writeText(visibleText(entries));
}
