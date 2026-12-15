import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Board } from '@ab/shared';
import { MobileBoard, ColumnTabs } from './MobileBoard';
import { activeColumnIndex, columnCount, swipeTarget } from './logic';

const board = {
  project: { id: 'p', key: 'P' },
  columns: [
    { id: 'a', name: 'Backlog', projectId: 'p', position: 0 },
    { id: 'b', name: 'Doing', projectId: 'p', position: 1 },
  ],
  tickets: [{ id: 't1', columnId: 'a', position: 0 }],
  hidden: { a: 4 },
} as unknown as Board;

describe('mobile column logic', () => {
  it('counts loaded plus hidden tickets', () => {
    expect(columnCount(board, 'a')).toBe(5);
    expect(columnCount(board, 'b')).toBe(0);
  });
  it('falls back to the first column', () => {
    expect(activeColumnIndex(board.columns, null)).toBe(0);
    expect(activeColumnIndex(board.columns, 'b')).toBe(1);
  });
  it('swipes with threshold and clamping', () => {
    expect(swipeTarget(0, 2, -80, 0)).toBe(1);
    expect(swipeTarget(1, 2, -80, 0)).toBe(1);
    expect(swipeTarget(1, 2, 80, 0)).toBe(0);
    expect(swipeTarget(0, 2, 80, 0)).toBe(0);
    expect(swipeTarget(0, 2, -20, 0)).toBe(0);
    expect(swipeTarget(0, 2, -80, 90)).toBe(0);
  });
});

describe('ColumnTabs', () => {
  it('shows name and count and selects', () => {
    const onSelect = vi.fn();
    render(<ColumnTabs board={board} activeId="a" onSelect={onSelect} />);
    expect(screen.getByRole('tab', { name: /Backlog/ }).textContent).toContain('5');
    expect(screen.getByRole('tab', { name: /Backlog/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: /Doing/ }));
    expect(onSelect).toHaveBeenCalledWith('b');
  });
});

describe('MobileBoard', () => {
  it('renders only the active column and switches on swipe', () => {
    const onChange = vi.fn();
    render(
      <MobileBoard board={board} activeId="a" onChange={onChange}>
        {(id) => <p>Spalte {id}</p>}
      </MobileBoard>,
    );
    expect(screen.getByText('Spalte a')).toBeTruthy();
    expect(screen.queryByText('Spalte b')).toBeNull();
    const area = screen.getByText('Spalte a').parentElement!.parentElement!;
    fireEvent.touchStart(area, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(area, { changedTouches: [{ clientX: 80, clientY: 105 }] });
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
