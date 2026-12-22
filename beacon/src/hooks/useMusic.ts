import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { MediaPlayer, Playlist } from '../types/music';
import { HomeAssistantClient } from '../api/homeassistant';
import {
  getMediaPlayers,
  parseMediaPlayer,
  play as apiPlay,
  pause as apiPause,
  next as apiNext,
  previous as apiPrevious,
  setVolume as apiSetVolume,
  playPlaylist as apiPlayPlaylist,
  setShuffle as apiSetShuffle,
} from '../api/music';
import { fetchPlaylists } from '../api/musicLibrary';

interface UseMusicReturn {
  players: MediaPlayer[];
  activePlayer: MediaPlayer | null;
  play: (entityId?: string) => Promise<void>;
  pause: (entityId?: string) => Promise<void>;
  next: (entityId?: string) => Promise<void>;
  previous: (entityId?: string) => Promise<void>;
  setVolume: (level: number, entityId?: string) => Promise<void>;
  selectedPlayerId: string | null;
  selectPlayer: (entityId: string) => void;
  /** Library playlists for the browse grid. */
  playlists: Playlist[];
  playlistsLoading: boolean;
  refreshPlaylists: () => void;
  /** Speakers chosen as the play/shuffle target (multi-select chips). */
  selectedPlayerIds: string[];
  toggleSpeaker: (entityId: string) => void;
  /** True only when every selected speaker is currently shuffling. */
  shuffleOn: boolean;
  /** Play a playlist by name on the selected speakers. */
  playPlaylist: (name: string) => Promise<void>;
  /** Turn shuffle on/off on the selected speakers. */
  setShuffle: (on: boolean) => Promise<void>;
}

export interface UseMusicOptions {
  /** media_player entities to offer (Settings → Integrations → Music). Empty = every player. */
  playerIds?: string[];
  /** Player selected before the user picks one (Settings → Integrations → Default Player). */
  defaultPlayer?: string;
  /** Display names by entity_id, replacing Home Assistant's friendly_name (Settings file only). */
  playerNames?: Record<string, string>;
}

export function useMusic(
  getClient: () => HomeAssistantClient | null,
  connected: boolean,
  options: UseMusicOptions = {},
): UseMusicReturn {
  const [rawPlayers, setPlayers] = useState<MediaPlayer[]>([]);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>(
    options.defaultPlayer ? [options.defaultPlayer] : [],
  );
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const playlistsLoadedRef = useRef(false);
  const subscriptionRef = useRef<number | null>(null);
  const userPickedRef = useRef(false);
  const userToggledRef = useRef(false);

  // Stable key so a fresh array with the same ids does not resubscribe
  const allowKey = (options.playerIds ?? []).join(',');
  const defaultPlayer = options.defaultPlayer ?? '';
  const namesKey = JSON.stringify(options.playerNames ?? {});
  const players = useMemo(() => {
    const names = JSON.parse(namesKey) as Record<string, string>;
    return rawPlayers.map((p) => (names[p.entity_id] ? { ...p, friendly_name: names[p.entity_id] } : p));
  }, [rawPlayers, namesKey]);

  const activePlayer =
    players.find((p) => p.state === 'playing') ||
    players.find((p) => p.entity_id === selectedPlayerIds[0]) ||
    players.find((p) => p.entity_id === selectedPlayerId) ||
    null;

  // True only when every selected speaker reports shuffle on.
  const shuffleOn =
    selectedPlayerIds.length > 0 &&
    selectedPlayerIds.every((id) => players.find((p) => p.entity_id === id)?.shuffle === true);

  // Apply the default player once players are known, until the user picks one.
  useEffect(() => {
    if (userPickedRef.current || !defaultPlayer) return;
    if (players.some((p) => p.entity_id === defaultPlayer)) {
      setSelectedPlayerId(defaultPlayer);
    }
  }, [players, defaultPlayer]);

  // Fetch players and subscribe to state changes (or poll in REST mode)
  useEffect(() => {
    if (!connected) return;
    const client = getClient();
    const allowIds = allowKey ? allowKey.split(',') : [];
    const allowSet = new Set(allowIds);
    let cancelled = false;

    async function init() {
      // Initial fetch — works via WS or REST
      const initialPlayers = await getMediaPlayers(client, allowIds);
      if (!cancelled) {
        setPlayers(initialPlayers);
      }

      // If we have a WS client, subscribe to live state changes
      if (client?.isConnected) {
        const subId = await client.subscribeStateChanges((event: Record<string, unknown>) => {
          const data = event as {
            data?: {
              new_state?: {
                entity_id: string;
                state: string;
                attributes: Record<string, unknown>;
              };
            };
          };
          const newState = data.data?.new_state;
          if (!newState || !newState.entity_id.startsWith('media_player.')) return;
          if (allowSet.size > 0 && !allowSet.has(newState.entity_id)) return;

          const parsed = parseMediaPlayer(newState);
          setPlayers((prev) => {
            const exists = prev.some((p) => p.entity_id === newState.entity_id);
            if (exists) {
              return prev.map((p) =>
                p.entity_id === newState.entity_id ? parsed : p,
              );
            }
            return [...prev, parsed];
          });
        });

        if (!cancelled) {
          subscriptionRef.current = subId;
        }
      }
    }

    init().catch(console.error);

    // In REST-only mode, poll every 10s (skip when tab is hidden)
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    if (!client?.isConnected) {
      pollInterval = setInterval(async () => {
        if (document.hidden || cancelled) return;
        try {
          const updated = await getMediaPlayers(null, allowIds);
          if (!cancelled) setPlayers(updated);
        } catch { /* ignore poll errors */ }
      }, 10_000);
    }

    return () => {
      cancelled = true;
      if (subscriptionRef.current !== null && client) {
        client.unsubscribe(subscriptionRef.current);
        subscriptionRef.current = null;
      }
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [connected, getClient, allowKey]);

  const resolveEntityId = useCallback(
    (entityId?: string) => entityId || activePlayer?.entity_id || selectedPlayerId,
    [activePlayer, selectedPlayerId],
  );

  const play = useCallback(
    async (entityId?: string) => {
      const client = getClient();
      const id = resolveEntityId(entityId);
      if (!id) return;
      await apiPlay(client, id);
    },
    [getClient, resolveEntityId],
  );

  const pause = useCallback(
    async (entityId?: string) => {
      const client = getClient();
      const id = resolveEntityId(entityId);
      if (!id) return;
      await apiPause(client, id);
    },
    [getClient, resolveEntityId],
  );

  const next = useCallback(
    async (entityId?: string) => {
      const client = getClient();
      const id = resolveEntityId(entityId);
      if (!id) return;
      await apiNext(client, id);
    },
    [getClient, resolveEntityId],
  );

  const previous = useCallback(
    async (entityId?: string) => {
      const client = getClient();
      const id = resolveEntityId(entityId);
      if (!id) return;
      await apiPrevious(client, id);
    },
    [getClient, resolveEntityId],
  );

  const setVolume = useCallback(
    async (level: number, entityId?: string) => {
      const client = getClient();
      const id = resolveEntityId(entityId);
      if (!id) return;
      await apiSetVolume(client, id, level);
    },
    [getClient, resolveEntityId],
  );

  const selectPlayer = useCallback((entityId: string) => {
    userPickedRef.current = true;
    setSelectedPlayerId(entityId);
  }, []);

  const toggleSpeaker = useCallback((entityId: string) => {
    userToggledRef.current = true;
    setSelectedPlayerIds((prev) =>
      prev.includes(entityId) ? prev.filter((x) => x !== entityId) : [...prev, entityId],
    );
  }, []);

  // Settings load async: pre-select the default speaker once it arrives, until
  // the user picks their own. Without this, nothing is selected on first load
  // and play/shuffle stay disabled.
  useEffect(() => {
    if (userToggledRef.current || !options.defaultPlayer) return;
    const dp = options.defaultPlayer;
    setSelectedPlayerIds((prev) => (prev.length === 0 ? [dp] : prev));
  }, [options.defaultPlayer]);

  // Load the playlist library (once per connection; refreshPlaylists re-runs it).
  const loadPlaylists = useCallback(() => {
    setPlaylistsLoading(true);
    fetchPlaylists()
      .then((pls) => setPlaylists(pls))
      .finally(() => setPlaylistsLoading(false));
  }, []);

  useEffect(() => {
    if (!connected || playlistsLoadedRef.current) return;
    playlistsLoadedRef.current = true;
    loadPlaylists();
  }, [connected, loadPlaylists]);

  const playPlaylist = useCallback(
    async (name: string) => {
      await apiPlayPlaylist(name, selectedPlayerIds);
    },
    [selectedPlayerIds],
  );

  const setShuffle = useCallback(
    async (on: boolean) => {
      await apiSetShuffle(selectedPlayerIds, on);
    },
    [selectedPlayerIds],
  );

  return {
    playlists,
    playlistsLoading,
    refreshPlaylists: loadPlaylists,
    selectedPlayerIds,
    toggleSpeaker,
    shuffleOn,
    playPlaylist,
    setShuffle,
    players,
    activePlayer,
    play,
    pause,
    next,
    previous,
    setVolume,
    selectedPlayerId,
    selectPlayer,
  };
}
