import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
import { WeekCalendar } from './WeekCalendar';

vi.mock('../hooks/useWeatherForecast', () => ({
  useWeatherForecast: () => [],
}));

// Thursday, so Sunday- and Monday-start weeks differ.
const TODAY = new Date('2026-09-24T12:00:00');

function renderCalendar(weekStartsOn: 0 | 1, onVisibleWeekChange = vi.fn()) {
  const props = {
    events: [],
    hiddenCalendars: new Set<string>(),
    onEventClick: vi.fn(),
    onSlotClick: vi.fn(),
    onVisibleWeekChange,
  };
  const utils = render(<WeekCalendar {...props} weekStartsOn={weekStartsOn} />);
  return {
    ...utils,
    onVisibleWeekChange,
    rerenderWith: (next: 0 | 1) =>
      utils.rerender(<WeekCalendar {...props} weekStartsOn={next} />),
  };
}

function lastReportedDay(fn: ReturnType<typeof vi.fn>) {
  return format(fn.mock.calls.at(-1)![0] as Date, 'yyyy-MM-dd');
}

describe('WeekCalendar weekStartsOn', () => {
  beforeEach(() => {
    // jsdom has no matchMedia; WeekCalendar's useIsMobile needs one.
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts the week on Sunday when weekStartsOn is 0', () => {
    const { onVisibleWeekChange } = renderCalendar(0);
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-09-20');
  });

  it('starts the week on Monday when weekStartsOn is 1', () => {
    const { onVisibleWeekChange } = renderCalendar(1);
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-09-21');
  });

  it('reports the new week start when the setting changes while mounted', () => {
    const { onVisibleWeekChange, rerenderWith } = renderCalendar(0);
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-09-20');

    rerenderWith(1);
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-09-21');
  });
});

describe('WeekCalendar day rollover', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    vi.useFakeTimers();
    // Saturday night, the last minutes of a Sunday-start week.
    vi.setSystemTime(new Date('2026-12-19T23:58:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens scrolled to the current hour', () => {
    vi.setSystemTime(new Date('2026-12-19T15:00:00'));
    const { container } = renderCalendar(0);
    const scrolled = [...container.querySelectorAll('*')].map((el) => el.scrollTop);
    expect(Math.max(...scrolled)).toBeGreaterThan(0);
  });

  it('moves to the new week at midnight without a reload', () => {
    const { onVisibleWeekChange } = renderCalendar(0);
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-12-13');
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-12-20');
  });

  it('returns to the current week at midnight when left on another week', () => {
    const { onVisibleWeekChange } = renderCalendar(0);
    fireEvent.click(screen.getByText('+4w'));
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2027-01-10');
    act(() => { vi.advanceTimersByTime(3 * 60_000); });
    expect(lastReportedDay(onVisibleWeekChange)).toBe('2026-12-20');
  });
});
