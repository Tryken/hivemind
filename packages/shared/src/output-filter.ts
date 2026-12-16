/**
 * HIVE-40 token diet: noisy commands (tests, lint, typecheck, build, install) run through a small wrapper that
 * prints only a summary and the failures. The agent sees the essentials; the full log never enters its
 * context. The wrapper is a standalone CommonJS script the local app writes to disk (FILTER_SCRIPT).
 */

/** Commands worth condensing; everything else runs unchanged. */
export const NOISY_COMMAND =
  /^pnpm\s+(?:(?:-r|--recursive|-w|--workspace-root|--filter\s+\S+|-F\s+\S+)\s+)*(?:run\s+)?(?:test(?::\w+)?|verify|lint|typecheck|build|install|i|add|exec\s+(?:vitest|tsc|eslint|playwright|prettier))(?:\s|$)/;

export const isNoisy = (command: string): boolean => NOISY_COMMAND.test(command.trim());

/** HIVE-82: `pnpm install|i|add ...` (single command, no shell operators); these run through the app's install lock */
export const isInstallCommand = (command: string): boolean =>
  /^pnpm\s+(?:(?:-r|--recursive|-w|--workspace-root|--filter\s+\S+|-F\s+\S+)\s+)*(?:install|i|add)(?:\s|$)/.test(command.trim()) &&
  !/[;&|<>`$()]/.test(command);

/** HIVE-82: install without new packages and without lockfile changes (a no-op when the lockfile is unchanged) */
export function isPlainInstall(command: string): boolean {
  const tokens = command.trim().split(/\s+/);
  if (tokens[0] !== 'pnpm') return false;
  let verb = '';
  let skip = false;
  for (const x of tokens.slice(1)) {
    if (skip) skip = false;
    else if (x === '--filter' || x === '-F') skip = true;
    else if (x === '--no-frozen-lockfile' || x === '--fix-lockfile' || x === '--lockfile-only') return false;
    else if (x.startsWith('-')) continue;
    else if (!verb) verb = x;
    else return false;
  }
  return verb === 'install' || verb === 'i';
}

/** Command that only prints `text` and exits with `code` (replaces a command the app ran itself). */
export function echoCommand(text: string, code = 0): string {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  return `node -e "process.stdout.write(Buffer.from('${b64}','base64').toString()+'\\n');process.exit(${code})"`;
}

/** Root scripts that fan out over every package through turbo (no --filter). */
const TURBO_ROOT = /^pnpm\s+(?:run\s+)?(?:test(?::\w+)?|typecheck|build)(?:\s|$)/;

/**
 * HIVE-54: in agent runs, turbo tasks run one package at a time. Otherwise every package starts its own
 * test workers at once and a few agents put 100 node processes on the machine.
 */
export function serializeTurbo(command: string): string {
  const c = command.trim();
  if (!TURBO_ROOT.test(c) || /--concurrency\b/.test(c)) return command;
  return `${c} --concurrency=1`;
}

/** HIVE-54: at most 2 test workers per Vitest run in agent runs (Vitest reads these natively). */
export const AGENT_TEST_ENV: Record<string, string> = {
  VITEST_MAX_FORKS: '2',
  VITEST_MIN_FORKS: '1',
  VITEST_MAX_THREADS: '2',
  VITEST_MIN_THREADS: '1',
};

/** Command that runs `command` through the filter script; the original travels base64-encoded (no quoting issues). */
export function wrapCommand(command: string, scriptPath: string): string {
  const path = scriptPath.replace(/\\/g, '/');
  return `node '${path}' ${Buffer.from(command, 'utf8').toString('base64')}`;
}

/** Source of the wrapper (self-contained, no dependencies). Keep in sync with the tests in output-filter.test.ts. */
export const FILTER_SCRIPT = String.raw`'use strict';
// Hivemind output filter: runs a command, prints summary + failures only (HIVE-40).
const { spawnSync } = require('node:child_process');
const command = Buffer.from(process.argv[2] || '', 'base64').toString('utf8');
const r = spawnSync(command, {
  shell: true,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
  env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: 'true' },
});
const code = r.status === null ? 1 : r.status;
const text = ((r.stdout || '') + '\n' + (r.stderr || '') + (r.error ? '\n' + r.error.message : ''))
  .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
  .replace(/\r/g, '');
const lines = text.split('\n');
// HIVE-160: pnpm verify keeps every error line and writes the full log to .hivemind/verify.log
const isVerify = /^\s*pnpm\s+(?:run\s+)?verify(?:\s|$)/.test(command);
let logNote = '';
if (isVerify) {
  try {
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = path.join(process.cwd(), '.hivemind');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'verify.log'), text);
    logNote = ' Volles Protokoll: .hivemind/verify.log';
  } catch (e) {
    logNote = ' (Protokoll konnte nicht geschrieben werden)';
  }
}
const PROBLEM = /(FAIL\b|✗|×|AssertionError|TypeError|ReferenceError|SyntaxError|Error:|error TS\d+|ERR_|ELIFECYCLE|ERR!|Expected|Received|expected .* to |threshold|not met|✖ \d+ problem|^\s*\d+:\d+\s+error\b|Cannot find|Command failed|exited with)/;
const LOCATION = /(❯ .*:\d+|^\s*(\/|[A-Za-z]:[\\/]|\.{0,2}\/?[\w@.-]+\/)[^\s]*\.(m?[jt]sx?|json|vue|css)(:\d+(:\d+)?)?\s*$)/;
const SUMMARY = /^\s*(Test Files|Tests|Duration|Snapshots|Tasks:|Cached:|All files|Statements|Branches|Functions|Lines|Done in|Progress:|Packages:|✓ built|built in|✖|Found \d+ error)/;
const cut = (s) => (s.length > 300 ? s.slice(0, 299) + '…' : s);
const out = [];
const seen = new Set();
const keep = (i) => {
  if (i < 0 || i >= lines.length || seen.has(i) || !lines[i].trim()) return;
  seen.add(i);
  out.push([i, cut(lines[i])]);
};
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (SUMMARY.test(l)) keep(i);
  if (code !== 0 && (PROBLEM.test(l) || LOCATION.test(l))) {
    keep(i - 1);
    keep(i);
    for (let k = 1; k <= 4; k++) keep(i + k);
  }
}
out.sort((a, b) => a[0] - b[0]);
let shown = out.map((x) => x[1]);
if (code !== 0 && shown.length < 3) shown = lines.filter((l) => l.trim()).slice(-40).map(cut);
if (!isVerify && shown.length > 150) shown = [...shown.slice(0, 120), '… (' + (shown.length - 150) + ' Zeilen ausgelassen) …', ...shown.slice(-30)];
const shortCmd = command.length > 160 ? command.slice(0, 159) + '…' : command;
const head = code === 0 ? '✓ ' + shortCmd + ' ok' : '✗ ' + shortCmd + ' fehlgeschlagen (Exit-Code ' + code + ')';
process.stdout.write([head, ...shown, '(Ausgabe gekürzt von ' + lines.length + ' Zeilen; volle Ausgabe nur bei Bedarf mit engerem Befehl.' + logNote + ')'].join('\n') + '\n');
process.exit(code);
`;
