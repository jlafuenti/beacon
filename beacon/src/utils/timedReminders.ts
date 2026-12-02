/**
 * Timed voice reminders (Lafuenti fork). They live in a HA to-do list; the
 * description holds who it is for (`for:Jesse`, `for:Katie`, `for:Both`) and,
 * once delivered, `fired:<timestamp>`. An item stays open until someone ticks it.
 */
export interface ReminderItem {
  uid: string;
  summary: string;
  status?: string;
  due?: string;
  description?: string | null;
}

export interface ReminderRow {
  uid: string;
  summary: string;
  due: Date | null;
  who: string;
  past: boolean;
}

export function reminderRows(items: ReminderItem[], now: Date): ReminderRow[] {
  return items
    .filter((i) => i.status !== 'completed')
    .map((i) => {
      const parsed = i.due ? new Date(i.due) : null;
      const due = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
      const person = /for:(\w+)/.exec(i.description ?? '')?.[1] ?? 'Jesse';
      return {
        uid: i.uid,
        summary: i.summary,
        due,
        who: person === 'Both' ? 'Jesse & Katie' : person,
        past: !!due && due.getTime() <= now.getTime(),
      };
    })
    .sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
}
