export type MediaPlayerState = 'playing' | 'paused' | 'idle' | 'off' | 'unavailable';

export interface MediaPlayer {
  entity_id: string;
  friendly_name: string;
  state: MediaPlayerState;
  media_title?: string;
  media_artist?: string;
  media_album_name?: string;
  media_content_id?: string;
  media_duration?: number;
  media_position?: number;
  /** ISO time at which media_position was true. */
  media_position_updated_at?: string;
  entity_picture?: string;
  /** HA's own proxy path for the art (relative, token-signed); loads where entity_picture's host does not. */
  entity_picture_local?: string;
  app_name?: string;
  device_class?: string;
  volume_level?: number;
  is_volume_muted?: boolean;
  shuffle?: boolean;
}

export interface Playlist {
  /** Music Assistant library uri, e.g. library://playlist/51. */
  uri: string;
  name: string;
  /** Cover-art URL, or null when the playlist has no art. */
  image: string | null;
}

export interface QueueItem {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  image_url?: string;
}

export interface MusicQueue {
  items: QueueItem[];
}
