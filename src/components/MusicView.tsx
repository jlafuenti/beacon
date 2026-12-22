import { useState, useEffect, useRef } from 'react';
import { albumArtUrl } from '../utils/albumArt';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Shuffle,
  RefreshCw,
  Music,
} from 'lucide-react';
import { MediaPlayer, Playlist } from '../types/music';
import { useTranslation } from '../i18n';

export interface MusicSpeaker {
  entity_id: string;
  name: string;
  selected: boolean;
}

interface MusicViewProps {
  // Now playing (the active/selected speaker)
  activePlayer: MediaPlayer | null;
  onPlay: (entityId?: string) => void;
  onPause: (entityId?: string) => void;
  onNext: (entityId?: string) => void;
  onPrevious: (entityId?: string) => void;
  onSetVolume: (level: number, entityId?: string) => void;
  // Browse: speakers, shuffle, playlists
  speakers: MusicSpeaker[];
  onToggleSpeaker: (entityId: string) => void;
  shuffleOn: boolean;
  onSetShuffle: (on: boolean) => void;
  playlists: Playlist[];
  playlistsLoading: boolean;
  onRefreshPlaylists: () => void;
  onPlayPlaylist: (name: string) => void;
}

/**
 * Formats seconds into m:ss.
 */
function formatTime(seconds: number | undefined): string {
  if (seconds == null || isNaN(seconds)) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** One playlist tile. Falls back to a placeholder when there is no art, or the art fails to load. */
function PlaylistTile({
  playlist,
  disabled,
  onPlay,
}: {
  playlist: Playlist;
  disabled: boolean;
  onPlay: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const showArt = playlist.image && !failed;
  return (
    <button
      type="button"
      className="music-playlist-tile"
      disabled={disabled}
      onClick={onPlay}
      title={playlist.name}
    >
      <div className="music-playlist-art">
        {showArt ? (
          <img src={playlist.image!} alt="" onError={() => setFailed(true)} />
        ) : (
          <div className="music-playlist-art--placeholder">
            <Music size={28} strokeWidth={1.5} />
          </div>
        )}
      </div>
      <span className="music-playlist-name">{playlist.name}</span>
    </button>
  );
}

export function MusicView({
  activePlayer,
  onPlay,
  onPause,
  onNext,
  onPrevious,
  onSetVolume,
  speakers,
  onToggleSpeaker,
  shuffleOn,
  onSetShuffle,
  playlists,
  playlistsLoading,
  onRefreshPlaylists,
  onPlayPlaylist,
}: MusicViewProps) {
  const { t } = useTranslation();

  const player = activePlayer;
  const isPlaying = player?.state === 'playing';
  const canPlay = speakers.some((s) => s.selected);

  // Track elapsed position locally for a smooth progress bar.
  const [position, setPosition] = useState(player?.media_position ?? 0);
  const animRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setPosition(player?.media_position ?? 0);
  }, [player?.media_position]);

  useEffect(() => {
    if (animRef.current) clearInterval(animRef.current);
    if (!isPlaying) return;
    animRef.current = setInterval(() => {
      setPosition((prev) => prev + 1);
    }, 1000);
    return () => {
      if (animRef.current) clearInterval(animRef.current);
    };
  }, [isPlaying, player?.media_position]);

  // Empty state: no speakers configured in Settings → Integrations → Music.
  if (speakers.length === 0) {
    return (
      <div className="music-view" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 40 }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🎵</div>
          <h2 style={{ fontSize: '1.2rem', color: 'var(--text-primary)', marginBottom: 8 }}>{t('music.noPlayers')}</h2>
          <p style={{ fontSize: '0.9rem' }}>{t('music.noPlayersDesc')}</p>
        </div>
      </div>
    );
  }

  const duration = player?.media_duration ?? 0;
  const progress = duration > 0 ? Math.min(position / duration, 1) : 0;
  const artSrc = albumArtUrl(player);

  return (
    <div className="music-view music-view--browse">
      {/* Speaker chips + shuffle */}
      <div className="music-browse-topbar">
        <div className="music-speaker-chips" role="group" aria-label={t('music.speakers')}>
          {speakers.map((s) => (
            <button
              key={s.entity_id}
              type="button"
              className={`music-speaker-chip ${s.selected ? 'music-speaker-chip--on' : ''}`}
              aria-pressed={s.selected}
              onClick={() => onToggleSpeaker(s.entity_id)}
            >
              {s.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`music-shuffle-toggle ${shuffleOn ? 'music-shuffle-toggle--on' : ''}`}
          aria-pressed={shuffleOn}
          disabled={!canPlay}
          onClick={() => onSetShuffle(!shuffleOn)}
        >
          <Shuffle size={18} />
          <span>{t('music.shuffle')}</span>
        </button>
      </div>

      <div className="music-browse-body">
        {/* Now playing */}
        <div className="music-nowplaying-panel">
          <div className="music-art-container">
            {artSrc ? (
              <img className="music-art" src={artSrc} alt={player?.media_album_name || t('music.albumArt')} />
            ) : (
              <div className="music-art music-art--placeholder">
                <Volume2 size={64} strokeWidth={1} />
              </div>
            )}
          </div>

          <div className="music-track-info">
            <h2 className="music-track-title">
              {player?.media_title || player?.app_name || t('music.nowPlaying')}
            </h2>
            <p className="music-track-artist">{player?.media_artist || ''}</p>
            {player?.media_album_name && <p className="music-track-album">{player.media_album_name}</p>}
          </div>

          <div className="music-progress">
            <span className="music-progress-time">{formatTime(position)}</span>
            <div className="music-progress-bar">
              <div className="music-progress-fill" style={{ width: `${progress * 100}%` }} />
            </div>
            <span className="music-progress-time">{formatTime(duration)}</span>
          </div>

          <div className="music-controls">
            <button
              type="button"
              className="music-control-btn"
              onClick={() => onPrevious(player?.entity_id)}
              aria-label={t('music.previousTrack')}
            >
              <SkipBack size={28} />
            </button>
            <button
              type="button"
              className="music-control-btn music-control-btn--play"
              onClick={() => (isPlaying ? onPause : onPlay)(player?.entity_id)}
              aria-label={isPlaying ? t('music.pause') : t('music.play')}
            >
              {isPlaying ? <Pause size={32} /> : <Play size={32} />}
            </button>
            <button
              type="button"
              className="music-control-btn"
              onClick={() => onNext(player?.entity_id)}
              aria-label={t('music.nextTrack')}
            >
              <SkipForward size={28} />
            </button>
          </div>

          <div className="music-volume">
            <button
              type="button"
              className="music-volume-btn"
              onClick={() =>
                onSetVolume(player?.is_volume_muted ? player.volume_level || 0.5 : 0, player?.entity_id)
              }
              aria-label={player?.is_volume_muted ? t('music.unmute') : t('music.mute')}
            >
              {player?.is_volume_muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
            </button>
            <input
              type="range"
              className="music-volume-slider"
              min={0}
              max={1}
              step={0.02}
              value={player?.is_volume_muted ? 0 : player?.volume_level ?? 0.5}
              onChange={(e) => onSetVolume(parseFloat(e.target.value), player?.entity_id)}
              aria-label={t('music.volume')}
            />
          </div>
        </div>

        {/* Playlist grid */}
        <div className="music-playlist-panel">
          <div className="music-playlist-header">
            <h2>{t('music.playlists')}</h2>
            <button
              type="button"
              className="music-playlist-refresh"
              onClick={onRefreshPlaylists}
              aria-label={t('music.refresh')}
            >
              <RefreshCw size={16} />
            </button>
          </div>
          {playlistsLoading ? (
            <div className="music-playlist-state">{t('music.playlistsLoading')}</div>
          ) : playlists.length === 0 ? (
            <div className="music-playlist-state">{t('music.noPlaylists')}</div>
          ) : (
            <div className="music-playlist-grid">
              {playlists.map((pl) => (
                <PlaylistTile
                  key={pl.uri}
                  playlist={pl}
                  disabled={!canPlay}
                  onPlay={() => onPlayPlaylist(pl.name)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
