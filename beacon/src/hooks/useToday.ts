import { useEffect, useState } from 'react';
import { isSameDay, startOfDay } from 'date-fns';

const CHECK_MS = 30_000;

/**
 * Start of the current local day, updated when the day changes (Lafuenti fork).
 * A wall display keeps its page open for weeks, so anything that reads the date
 * once on load falls behind. The clock is polled rather than timed to midnight:
 * a kiosk WebView can be frozen overnight, and a long timeout would drift.
 */
export function useToday(): Date {
  const [today, setToday] = useState<Date>(() => startOfDay(new Date()));

  useEffect(() => {
    const check = () => {
      const now = new Date();
      setToday((prev) => (isSameDay(prev, now) ? prev : startOfDay(now)));
    };
    const interval = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return today;
}
