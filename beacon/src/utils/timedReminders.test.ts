import { describe, expect, it } from 'vitest';
import { reminderRows } from './timedReminders';

const now = new Date('2026-12-02T16:40:00-05:00');

describe('reminderRows', () => {
  it('drops completed items, sorts by due time and marks past ones', () => {
    const rows = reminderRows([
      { uid: 'b', summary: 'Later', status: 'needs_action', due: '2026-12-03T08:00:00-05:00', description: 'for:Both' },
      { uid: 'x', summary: 'Done', status: 'completed', due: '2026-12-02T08:00:00-05:00', description: 'for:Jesse' },
      { uid: 'a', summary: 'Now', status: 'needs_action', due: '2026-12-02T16:35:00-05:00', description: 'for:Katie fired:1796247300' },
    ], now);
    expect(rows.map((r) => [r.uid, r.who, r.past])).toEqual([
      ['a', 'Katie', true],
      ['b', 'Jesse & Katie', false],
    ]);
  });

  it('survives a hand-made item with no due time or description', () => {
    expect(reminderRows([{ uid: 'c', summary: 'Plain', status: 'needs_action' }], now)[0])
      .toMatchObject({ due: null, who: 'Jesse', past: false });
  });
});
