import { describe, expect, it } from 'vitest';
import { RunManager } from './runner';
import { decide } from './permissions';

// The run loop and the permission policy are tested in packages/shared; here only the re-exports.
describe('shared runner re-exports', () => {
  it('exposes run loop and policy to the local agent', () => {
    expect(RunManager).toBeTypeOf('function');
    expect(decide).toBeTypeOf('function');
  });
});
