import { useState, useEffect } from 'react';
import { MediaPlayer } from '../types/music';

/**
 * Elapsed seconds of the player's current track, ticking while it plays.
 *
 * Home Assistant reports `media_position` as of `media_position_updated_at`,
 * so the live position is worked out from that pair. Counting up locally and
 * resetting when `media_position` changes is not enough: two tracks in a row
 * can both report 0, and the second would carry on from the first one's time.
 * Players that send no timestamp are timed from when this track was first seen.
 */
export function useMediaPosition(player: MediaPlayer | null | undefined): number {
  const base = player?.media_position ?? 0;
  const updatedAt = player?.media_position_updated_at;
  const duration = player?.media_duration ?? 0;
  const isPlaying = player?.state === 'playing';
  const track = [player?.entity_id, player?.media_content_id, player?.media_title].join('|');
  const [position, setPosition] = useState(base);

  useEffect(() => {
    const reported = updatedAt ? Date.parse(updatedAt) : NaN;
    const anchor = Number.isNaN(reported) ? Date.now() : reported;
    const update = () => {
      const elapsed = isPlaying ? Math.max(0, (Date.now() - anchor) / 1000) : 0;
      const current = base + elapsed;
      setPosition(duration > 0 ? Math.min(current, duration) : current);
    };
    update();
    if (!isPlaying) return;
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [base, updatedAt, duration, isPlaying, track]);

  return position;
}
