import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMediaPosition } from './useMediaPosition';
import type { MediaPlayer } from '../types/music';

const START = Date.parse('2026-12-24T14:00:00Z');
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

function player(patch: Partial<MediaPlayer>): MediaPlayer {
  return {
    entity_id: 'media_player.kitchen',
    friendly_name: 'Kitchen',
    state: 'playing',
    media_title: 'First',
    media_duration: 200,
    media_position: 0,
    ...patch,
  };
}

describe('useMediaPosition', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const render = (initial: MediaPlayer) =>
    renderHook(({ p }) => useMediaPosition(p), { initialProps: { p: initial } });
  const advance = (seconds: number) => act(() => { vi.advanceTimersByTime(seconds * 1000); });

  it.each([true, false])('starts over when the next track also reports 0 (timestamps: %s)', (stamped) => {
    const { result, rerender } = render(player({ media_position_updated_at: stamped ? at(0) : undefined }));
    advance(150);
    expect(result.current).toBe(150);

    rerender({ p: player({ media_title: 'Second', media_position_updated_at: stamped ? at(150) : undefined }) });
    expect(result.current).toBe(0);
    advance(5);
    expect(result.current).toBe(5);
  });

  it('counts from when the position was reported, not when it was fetched', () => {
    const { result } = render(player({ media_position: 30, media_position_updated_at: at(-10) }));
    expect(result.current).toBe(40);
  });

  it('holds the reported position while paused', () => {
    const { result } = render(player({ state: 'paused', media_position: 30, media_position_updated_at: at(-60) }));
    advance(10);
    expect(result.current).toBe(30);
  });

  it('never runs past the end of the track', () => {
    const { result } = render(player({ media_position: 195, media_position_updated_at: at(0) }));
    advance(20);
    expect(result.current).toBe(200);
  });
});
