/**
 * Sidebar state colours (Lafuenti fork).
 *
 * Four nav icons take a colour from the house's state: Alarm (armed red,
 * disarmed green), Timers (orange pulse while one runs), Chores (coral when
 * one is overdue, yellow when one is due, teal when nothing is) and Music
 * (purple while a speaker plays). Everything here is pure so it can be
 * tested without Home Assistant; the hooks feed it.
 */
import type { EntityState, VoiceTimer } from './houseTimers';

export type NavTone = 'red' | 'green' | 'orange' | 'coral' | 'yellow' | 'teal' | 'purple';
/** none = steady tint, pulse = ~2 s glow, fast = ~0.8 s glow (something is ringing / tripped). */
export type NavMotion = 'none' | 'pulse' | 'fast';

export interface NavIndicator {
  tone: NavTone;
  motion: NavMotion;
  /** Short reason, used for the button's title/aria text. */
  reason: string;
}

/** Only the views that carry a state colour. */
export type NavStateView = 'alarm' | 'housetimers' | 'chores' | 'music';
export type NavStates = Partial<Record<NavStateView, NavIndicator>>;

// ---------------------------------------------------------------------------
// Alarm
// ---------------------------------------------------------------------------

/**
 * Armed (any armed_*), arming and pending are red; triggered is red and fast;
 * disarmed is green; unknown, unavailable or not read yet is null (default colour).
 */
export function alarmIndicator(state: string | null | undefined): NavIndicator | null {
  if (!state) return null;
  if (state === 'disarmed') return { tone: 'green', motion: 'none', reason: 'disarmed' };
  if (state === 'triggered') return { tone: 'red', motion: 'fast', reason: 'triggered' };
  if (state.startsWith('armed_')) return { tone: 'red', motion: 'none', reason: 'armed' };
  if (state === 'arming' || state === 'pending') return { tone: 'red', motion: 'none', reason: state };
  return null;
}

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

export interface TimerSignalInput {
  /** Assist voice timers from the bridge cache; null when not asked (yet). */
  voiceTimers: VoiceTimer[] | null;
  /** timer.* helpers (tummy time) by entity id. */
  helperTimerIds: string[];
  /** sensor.<prefix>_vs_timers: Kiosk Satellite running-timer counts. */
  kioskTimerCountIds: string[];
  /** binary_sensor.<prefix>_alarm_ringing: a Kiosk alarm going off. */
  ringingIds: string[];
  entities: Record<string, EntityState | undefined>;
}

function isOn(e: EntityState | undefined): boolean {
  return e?.state === 'on';
}

function countOf(e: EntityState | undefined): number {
  if (!e) return 0;
  const n = Number(e.state);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Ringing beats running beats paused: ringing = orange fast pulse, running =
 * orange pulse, paused only = steady orange, nothing = null.
 */
export function timersIndicator(input: TimerSignalInput): NavIndicator | null {
  if (input.ringingIds.some((id) => isOn(input.entities[id]))) {
    return { tone: 'orange', motion: 'fast', reason: 'ringing' };
  }
  const voice = input.voiceTimers ?? [];
  const helpers = input.helperTimerIds.map((id) => input.entities[id]?.state);
  const running = voice.some((t) => t.is_active)
    || helpers.includes('active')
    || input.kioskTimerCountIds.some((id) => countOf(input.entities[id]) > 0);
  if (running) return { tone: 'orange', motion: 'pulse', reason: 'running' };
  const paused = voice.some((t) => !t.is_active) || helpers.includes('paused');
  if (paused) return { tone: 'orange', motion: 'none', reason: 'paused' };
  return null;
}

// ---------------------------------------------------------------------------
// Chores
// ---------------------------------------------------------------------------

/** The parts of a Chores-tab row this needs (see useGrocyChores). */
export interface ChoreRowLike {
  nextDue: string | null;
  overdue: boolean;
}

export interface MemberChoresLike {
  due: ChoreRowLike[];
  comingUp: ChoreRowLike[];
}

function isSameLocalDay(iso: string, now: Date): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/**
 * Uses the Chores tab's own rows: anything it marks overdue = coral; anything in
 * its Due section, or coming up today = yellow; otherwise teal. null until the
 * tab's data has loaded once.
 */
export function choresIndicator(groups: MemberChoresLike[] | null, now: Date = new Date()): NavIndicator | null {
  if (!groups) return null;
  const rows = groups.flatMap((g) => [...g.due, ...g.comingUp]);
  if (rows.some((r) => r.overdue)) return { tone: 'coral', motion: 'none', reason: 'overdue' };
  const dueToday = groups.some((g) => g.due.length > 0)
    || groups.some((g) => g.comingUp.some((r) => !!r.nextDue && isSameLocalDay(r.nextDue, now)));
  if (dueToday) return { tone: 'yellow', motion: 'none', reason: 'due today' };
  return { tone: 'teal', motion: 'none', reason: 'all done' };
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

export function musicIndicator(players: Array<{ state: string }>): NavIndicator | null {
  return players.some((p) => p.state === 'playing')
    ? { tone: 'purple', motion: 'none', reason: 'playing' }
    : null;
}

// ---------------------------------------------------------------------------

/** The entity ids the timers signal reads, from the Timers tab's own settings. */
export function timerSignalEntityIds(opts: {
  tummyTimers: Record<string, string>;
  kioskAlarmDevices: Array<{ prefix: string }>;
}): { helperTimerIds: string[]; kioskTimerCountIds: string[]; ringingIds: string[] } {
  return {
    helperTimerIds: Object.keys(opts.tummyTimers).filter(Boolean),
    kioskTimerCountIds: opts.kioskAlarmDevices.map((d) => `sensor.${d.prefix}_vs_timers`),
    ringingIds: opts.kioskAlarmDevices.map((d) => `binary_sensor.${d.prefix}_alarm_ringing`),
  };
}

/** Voice timer poll interval: never faster than 15 s; 0 or less = do not ask. */
export function clampVoicePollSeconds(seconds: number | undefined): number {
  if (seconds === undefined || !Number.isFinite(seconds)) return 30;
  if (seconds <= 0) return 0;
  return Math.max(15, Math.round(seconds));
}
