import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalMoves, isLocalMove, LOCAL_MOVE_MS, markLocalMove } from './localMoves';

describe('localMoves (HIVE-95)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    clearLocalMoves();
    vi.useRealTimers();
  });

  it('suppresses the layout animation for a ticket the user just moved', () => {
    markLocalMove('t1');
    expect(isLocalMove('t1')).toBe(true);
  });

  it('keeps animating moves by agents or other users (never marked)', () => {
    markLocalMove('t1');
    expect(isLocalMove('t2')).toBe(false);
  });

  it('animates again after the server event window has passed', () => {
    markLocalMove('t1');
    vi.advanceTimersByTime(LOCAL_MOVE_MS + 1);
    expect(isLocalMove('t1')).toBe(false);
  });
});
