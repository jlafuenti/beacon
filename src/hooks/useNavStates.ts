/**
 * Feeds the sidebar's state colours (Lafuenti fork). See utils/navState.ts.
 *
 * Sources, chosen to add as little load as possible:
 * - Alarm: the alarm state App already polls for the Alarm hold.
 * - Music: the players App already streams for the Music view.
 * - Chores: the Chores tab's own hook (sensor.grocy_chores + the two lists, once a minute).
 * - Timers: tummy-time timer helpers, Kiosk Satellite `sensor.<prefix>_vs_timers`
 *   counts and `binary_sensor.<prefix>_alarm_ringing` through the shared entity
 *   poller, plus Assist voice timers (Jarvis speakers have no entity for them)
 *   from the Timers bridge's cache, asked at most every `voicePollSeconds`
 *   (default 30, never under 15) and only while the page is visible.
 */
import { useEffect, useMemo, useState } from 'react';
import { useHaEntities } from './useHaEntities';
import { useGrocyChores } from './useGrocyChores';
import { fetchTimersSnapshot } from '../api/houseTimers';
import { hasToken } from '../api/ha-rest';
import type { FamilyMember } from '../types/family';
import type { VoiceTimer } from '../utils/houseTimers';
import {
  alarmIndicator,
  choresIndicator,
  musicIndicator,
  timersIndicator,
  timerSignalEntityIds,
  clampVoicePollSeconds,
  type NavStates,
} from '../utils/navState';

export interface UseNavStatesOptions {
  enabled: boolean;
  hiddenViews: string[];
  alarmState: string | null;
  players: Array<{ state: string }>;
  members: FamilyMember[];
  grocyChoresEnabled: boolean;
  grocyChoresSensor: string;
  grocyChoreLists: Record<string, string>;
  tummyTimers: Record<string, string>;
  kioskAlarmDevices: Array<{ prefix: string }>;
  voiceTimersEnabled: boolean;
  voicePollSeconds: number;
}

const EMPTY: string[] = [];

/** Assist voice timers from the bridge cache, or null when not asked. */
function useVoiceTimerPoll(enabled: boolean, seconds: number): VoiceTimer[] | null {
  const [timers, setTimers] = useState<VoiceTimer[] | null>(null);
  useEffect(() => {
    if (!enabled || seconds <= 0) {
      setTimers(null);
      return;
    }
    let cancelled = false;
    let busy = false;
    const poll = async () => {
      if (busy || document.hidden || !hasToken()) return;
      busy = true;
      try {
        const snap = await fetchTimersSnapshot({ voice: true, voiceMaxAgeMs: seconds * 1000, entityIds: [] });
        if (!cancelled) setTimers(snap.voice_error ? null : snap.voice_timers);
      } catch {
        if (!cancelled) setTimers(null);
      } finally {
        busy = false;
      }
    };
    void poll();
    const t = setInterval(() => { void poll(); }, seconds * 1000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [enabled, seconds]);
  return timers;
}

export function useNavStates(opts: UseNavStatesOptions): NavStates {
  const hidden = new Set(opts.hiddenViews);
  const timersOn = opts.enabled && !hidden.has('housetimers');
  const choresOn = opts.enabled && !hidden.has('chores') && opts.grocyChoresEnabled;

  const timerIds = useMemo(
    () => timerSignalEntityIds({ tummyTimers: opts.tummyTimers, kioskAlarmDevices: opts.kioskAlarmDevices }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(opts.tummyTimers), JSON.stringify(opts.kioskAlarmDevices)],
  );
  const subscribeIds = timersOn
    ? [...timerIds.helperTimerIds, ...timerIds.kioskTimerCountIds, ...timerIds.ringingIds]
    : EMPTY;
  const entities = useHaEntities(subscribeIds);
  const voiceTimers = useVoiceTimerPoll(
    timersOn && opts.voiceTimersEnabled,
    clampVoicePollSeconds(opts.voicePollSeconds),
  );

  const chores = useGrocyChores(opts.members, {
    enabled: choresOn,
    sensorEntity: opts.grocyChoresSensor,
    listsByMember: opts.grocyChoreLists,
  });

  if (!opts.enabled) return {};
  const states: NavStates = {};
  const alarm = alarmIndicator(opts.alarmState);
  if (alarm) states.alarm = alarm;
  if (timersOn) {
    const t = timersIndicator({ voiceTimers, ...timerIds, entities });
    if (t) states.housetimers = t;
  }
  if (choresOn) {
    const c = choresIndicator(chores.loaded ? chores.byMember : null);
    if (c) states.chores = c;
  }
  const m = musicIndicator(opts.players);
  if (m) states.music = m;
  return states;
}
