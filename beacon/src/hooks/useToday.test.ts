import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { format } from 'date-fns';
import { useToday } from './useToday';

describe('useToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T23:58:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const day = (d: Date) => format(d, 'yyyy-MM-dd HH:mm');

  it('moves to the new day within a minute of midnight', () => {
    const { result } = renderHook(() => useToday());
    expect(day(result.current)).toBe('2026-12-19 00:00');
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    expect(day(result.current)).toBe('2026-12-20 00:00');
  });

  it('keeps the same Date object while the day has not changed', () => {
    const { result } = renderHook(() => useToday());
    const first = result.current;
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(first);
  });

  it('catches up when the page becomes visible after being frozen', () => {
    const { result } = renderHook(() => useToday());
    vi.setSystemTime(new Date('2026-12-22T07:00:00'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(day(result.current)).toBe('2026-12-22 00:00');
  });
});
