import { dirname, join, sep } from 'node:path';

/**
 * The Agent SDK ships Claude Code as a native binary in a per-platform package. Inside the packaged app
 * it lives in app.asar, from where Windows cannot start it; electron-builder unpacks it (asarUnpack)
 * next to the archive, so point the SDK at app.asar.unpacked.
 */
export function claudeExecutable(
  resolve: (id: string) => string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | undefined {
  let pkg: string;
  try {
    pkg = resolve(`@anthropic-ai/claude-agent-sdk-${platform}-${arch}/package.json`);
  } catch {
    return undefined; // not installed: let the SDK find its binary itself
  }
  const bin = join(dirname(pkg), platform === 'win32' ? 'claude.exe' : 'claude');
  return bin.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`);
}
