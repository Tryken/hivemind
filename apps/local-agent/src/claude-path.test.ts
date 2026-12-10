import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeExecutable } from './claude-path';

describe('claudeExecutable', () => {
  it('points into app.asar.unpacked inside the packaged app', () => {
    const pkg = join(
      'D:',
      'Programme',
      'Hivemind',
      'resources',
      'app.asar',
      'node_modules',
      '@anthropic-ai',
      'claude-agent-sdk-win32-x64',
      'package.json',
    );
    const asked: string[] = [];
    const bin = claudeExecutable((id) => (asked.push(id), pkg), 'win32', 'x64');
    expect(asked).toEqual(['@anthropic-ai/claude-agent-sdk-win32-x64/package.json']);
    expect(bin).toBe(
      join(
        'D:',
        'Programme',
        'Hivemind',
        'resources',
        'app.asar.unpacked',
        'node_modules',
        '@anthropic-ai',
        'claude-agent-sdk-win32-x64',
        'claude.exe',
      ),
    );
    expect(bin).toContain(`app.asar.unpacked${sep}`);
  });

  it('leaves dev paths alone and names the binary per platform', () => {
    const pkg = join('repo', 'node_modules', 'x', 'package.json');
    expect(claudeExecutable(() => pkg, 'linux', 'x64')).toBe(join('repo', 'node_modules', 'x', 'claude'));
  });

  it('returns undefined when the platform package is missing', () => {
    expect(
      claudeExecutable(() => {
        throw new Error('not found');
      }),
    ).toBeUndefined();
  });
});
