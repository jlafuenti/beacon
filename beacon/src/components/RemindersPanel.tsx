import { useCallback, useEffect, useState } from 'react';
import { format, isToday, isTomorrow } from 'date-fns';
import { callHaService, fireHaEvent } from '../api/ha-rest';
import { useTranslation } from '../i18n';
import { ReminderItem, ReminderRow, reminderRows } from '../utils/timedReminders';

/** Right half of the To Do tab: open timed voice reminders (Lafuenti fork). */
export function RemindersPanel({ entityId }: { entityId: string }) {
  const { dateLocale } = useTranslation();
  const [rows, setRows] = useState<ReminderRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await callHaService('todo', 'get_items', { entity_id: entityId }, true) as {
        service_response?: Record<string, { items?: ReminderItem[] }>;
      };
      setRows(reminderRows(result?.service_response?.[entityId]?.items ?? [], new Date()));
      setFailed(false);
    } catch (err) {
      console.warn('RemindersPanel: failed to load', err);
      setFailed(true);
    }
  }, [entityId]);

  useEffect(() => {
    load();
    const interval = setInterval(load, 30_000);
    return () => clearInterval(interval);
  }, [load]);

  // Same event a phone's Done button sends, so the automation also clears the push on both phones.
  const handleDone = async (row: ReminderRow) => {
    setRows((prev) => prev?.filter((r) => r.uid !== row.uid) ?? prev);
    try {
      await fireHaEvent('mobile_app_notification_action', { action: `REMINDER_DONE__${row.uid}` });
    } catch (err) {
      console.warn('RemindersPanel: failed to mark done', err);
    }
    setTimeout(load, 2_000);
  };

  const whenLabel = (row: ReminderRow): string => {
    if (!row.due) return 'No time';
    const time = format(row.due, 'h:mm a', { locale: dateLocale });
    if (isToday(row.due)) return `Today ${time}`;
    if (isTomorrow(row.due)) return `Tomorrow ${time}`;
    return `${format(row.due, 'EEE, MMM d', { locale: dateLocale })} ${time}`;
  };

  return (
    <section className="reminders-panel" aria-label="Reminders">
      <h2 className="reminders-panel-title">Reminders</h2>
      <div className="grocery-view-list">
        {failed && <div className="reminders-panel-note">Can't reach Home Assistant. Retrying.</div>}
        {rows && rows.length === 0 && !failed && <div className="reminders-panel-note">No reminders waiting</div>}
        {rows && rows.length > 0 && (
          <div className="grocery-view-section">
            <div className="grocery-view-section-header">Open ({rows.length})</div>
            {rows.map((row) => (
              <div key={row.uid} className="grocery-view-item-row">
                <button
                  type="button"
                  className="grocery-view-item"
                  onClick={() => handleDone(row)}
                  aria-label={`Mark ${row.summary} done`}
                >
                  <span className="grocery-view-checkbox" />
                  <span className="reminders-panel-body">
                    <span className="grocery-view-item-name">{row.summary}</span>
                    <span className={`reminders-panel-when${row.past ? ' reminders-panel-when--past' : ''}`}>
                      {whenLabel(row)} · {row.who}
                    </span>
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
