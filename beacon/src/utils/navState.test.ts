import { describe, it, expect } from 'vitest';
import {
  alarmIndicator,
  timersIndicator,
  choresIndicator,
  musicIndicator,
  timerSignalEntityIds,
  clampVoicePollSeconds,
  type TimerSignalInput,
} from './navState';
import type { VoiceTimer, EntityState } from './houseTimers';

const ent = (entity_id: string, state: string): EntityState => ({ entity_id, state, attributes: {} });

describe('alarmIndicator', () => {
  it.each(['armed_away', 'armed_home', 'armed_night', 'armed_vacation', 'armed_custom_bypass'])('%s is steady red', (s) => {
    expect(alarmIndicator(s)).toMatchObject({ tone: 'red', motion: 'none' });
  });
  it('arming and pending are red', () => {
    expect(alarmIndicator('arming')?.tone).toBe('red');
    expect(alarmIndicator('pending')?.tone).toBe('red');
  });
  it('triggered flashes red', () => {
    expect(alarmIndicator('triggered')).toMatchObject({ tone: 'red', motion: 'fast' });
  });
  it('disarmed is green', () => {
    expect(alarmIndicator('disarmed')).toMatchObject({ tone: 'green', motion: 'none' });
  });
  it.each([null, undefined, '', 'unknown', 'unavailable'])('%s keeps the default colour', (s) => {
    expect(alarmIndicator(s as string | null)).toBeNull();
  });
});

const voice = (is_active: boolean): VoiceTimer => ({
  id: 'v', name: '', device_id: 'd', is_active,
  start_hours: 0, start_minutes: 5, start_seconds: 0, total_seconds_left: 120,
});

const ids = timerSignalEntityIds({
  tummyTimers: { 'timer.cassandra_tummy_time': 'Cassandra' },
  kioskAlarmDevices: [{ prefix: 'kitchen_display' }],
});

function timers(over: Partial<TimerSignalInput>): TimerSignalInput {
  return { voiceTimers: [], ...ids, entities: {}, ...over };
}

describe('timersIndicator', () => {
  it('derives entity ids from the Timers tab settings', () => {
    expect(ids).toEqual({
      helperTimerIds: ['timer.cassandra_tummy_time'],
      kioskTimerCountIds: ['sensor.kitchen_display_vs_timers'],
      ringingIds: ['binary_sensor.kitchen_display_alarm_ringing'],
    });
  });
  it('nothing running = default colour', () => {
    expect(timersIndicator(timers({ entities: { 'sensor.kitchen_display_vs_timers': ent('sensor.kitchen_display_vs_timers', '0.0') } }))).toBeNull();
    expect(timersIndicator(timers({ voiceTimers: null }))).toBeNull();
  });
  it('a running voice timer pulses orange', () => {
    expect(timersIndicator(timers({ voiceTimers: [voice(true)] }))).toMatchObject({ tone: 'orange', motion: 'pulse' });
  });
  it('a running tummy timer pulses', () => {
    const e = { 'timer.cassandra_tummy_time': ent('timer.cassandra_tummy_time', 'active') };
    expect(timersIndicator(timers({ entities: e }))?.motion).toBe('pulse');
  });
  it('a Kiosk timer count above zero pulses', () => {
    const e = { 'sensor.kitchen_display_vs_timers': ent('sensor.kitchen_display_vs_timers', '1.0') };
    expect(timersIndicator(timers({ entities: e }))?.motion).toBe('pulse');
  });
  it('paused only is steady orange', () => {
    expect(timersIndicator(timers({ voiceTimers: [voice(false)] }))).toMatchObject({ tone: 'orange', motion: 'none' });
    const e = { 'timer.cassandra_tummy_time': ent('timer.cassandra_tummy_time', 'paused') };
    expect(timersIndicator(timers({ entities: e }))?.motion).toBe('none');
  });
  it('running wins over paused', () => {
    expect(timersIndicator(timers({ voiceTimers: [voice(false), voice(true)] }))?.motion).toBe('pulse');
  });
  it('a ringing alarm pulses fast, even with nothing else running', () => {
    const e = { 'binary_sensor.kitchen_display_alarm_ringing': ent('binary_sensor.kitchen_display_alarm_ringing', 'on') };
    expect(timersIndicator(timers({ entities: e, voiceTimers: [voice(true)] }))).toMatchObject({ tone: 'orange', motion: 'fast' });
  });
  it('unavailable entities are ignored', () => {
    const e = { 'sensor.kitchen_display_vs_timers': ent('sensor.kitchen_display_vs_timers', 'unavailable') };
    expect(timersIndicator(timers({ entities: e }))).toBeNull();
  });
});

describe('choresIndicator', () => {
  const now = new Date(2026, 11, 4, 13, 0, 0);
  const todayIso = new Date(2026, 11, 4, 18, 0, 0).toISOString();
  const laterIso = new Date(2026, 11, 7, 9, 0, 0).toISOString();
  const pastIso = new Date(2026, 11, 1, 9, 0, 0).toISOString();

  it('null until the data has loaded', () => {
    expect(choresIndicator(null, now)).toBeNull();
  });
  it('overdue anywhere = coral', () => {
    expect(choresIndicator([
      { due: [{ nextDue: todayIso, overdue: false }], comingUp: [] },
      { due: [{ nextDue: pastIso, overdue: true }], comingUp: [] },
    ], now)).toMatchObject({ tone: 'coral' });
  });
  it('an open Due item with none overdue = yellow', () => {
    expect(choresIndicator([{ due: [{ nextDue: null, overdue: false }], comingUp: [] }], now)?.tone).toBe('yellow');
  });
  it('coming up later today = yellow', () => {
    expect(choresIndicator([{ due: [], comingUp: [{ nextDue: todayIso, overdue: false }] }], now)?.tone).toBe('yellow');
  });
  it('only later in the week = teal', () => {
    expect(choresIndicator([{ due: [], comingUp: [{ nextDue: laterIso, overdue: false }] }], now)?.tone).toBe('teal');
  });
  it('nothing at all = teal', () => {
    expect(choresIndicator([], now)?.tone).toBe('teal');
  });
});

describe('musicIndicator', () => {
  it('purple while any player plays', () => {
    expect(musicIndicator([{ state: 'idle' }, { state: 'playing' }])).toMatchObject({ tone: 'purple' });
  });
  it('default when paused or idle', () => {
    expect(musicIndicator([{ state: 'paused' }, { state: 'idle' }])).toBeNull();
    expect(musicIndicator([])).toBeNull();
  });
});

describe('clampVoicePollSeconds', () => {
  it('never below 15 s, 0 turns it off, default 30', () => {
    expect(clampVoicePollSeconds(5)).toBe(15);
    expect(clampVoicePollSeconds(45)).toBe(45);
    expect(clampVoicePollSeconds(0)).toBe(0);
    expect(clampVoicePollSeconds(undefined)).toBe(30);
  });
});
