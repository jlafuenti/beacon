import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useMusic } from './useMusic';
import * as musicApi from '../api/music';
import * as libraryApi from '../api/musicLibrary';
import type { MediaPlayer } from '../types/music';

vi.mock('../api/musicLibrary', () => ({ fetchPlaylists: vi.fn() }));
vi.mock('../api/music', () => ({
  getMediaPlayers: vi.fn(),
  parseMediaPlayer: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  next: vi.fn(),
  previous: vi.fn(),
  setVolume: vi.fn(),
  playPlaylist: vi.fn(),
  setShuffle: vi.fn(),
}));

function player(entity_id: string, shuffle?: boolean): MediaPlayer {
  return { entity_id, friendly_name: entity_id, state: 'idle', shuffle };
}

// REST mode: getClient returns null, so no WebSocket subscription is set up.
const getClient = () => null;

describe('useMusic — browse additions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(libraryApi.fetchPlaylists).mockResolvedValue([
      { uri: 'library://playlist/31', name: 'Cars', image: null },
    ]);
  });

  it('defaults selected speakers to the default player', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([player('media_player.kitchen')]);
    const { result } = renderHook(() =>
      useMusic(getClient, true, { playerIds: ['media_player.kitchen'], defaultPlayer: 'media_player.kitchen' }),
    );
    await waitFor(() => expect(result.current.selectedPlayerIds).toEqual(['media_player.kitchen']));
  });

  it('toggleSpeaker adds and removes a speaker', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([
      player('media_player.kitchen'),
      player('media_player.office'),
    ]);
    const { result } = renderHook(() =>
      useMusic(getClient, true, {
        playerIds: ['media_player.kitchen', 'media_player.office'],
        defaultPlayer: 'media_player.kitchen',
      }),
    );
    await waitFor(() => expect(result.current.selectedPlayerIds).toEqual(['media_player.kitchen']));
    act(() => result.current.toggleSpeaker('media_player.office'));
    expect(result.current.selectedPlayerIds).toContain('media_player.office');
    act(() => result.current.toggleSpeaker('media_player.kitchen'));
    expect(result.current.selectedPlayerIds).not.toContain('media_player.kitchen');
  });

  it('shuffleOn is true only when every selected player is shuffling', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([
      player('media_player.a', true),
      player('media_player.b', false),
    ]);
    const { result } = renderHook(() =>
      useMusic(getClient, true, {
        playerIds: ['media_player.a', 'media_player.b'],
        defaultPlayer: 'media_player.a',
      }),
    );
    await waitFor(() => expect(result.current.shuffleOn).toBe(true)); // [a], a shuffling
    act(() => result.current.toggleSpeaker('media_player.b')); // [a,b] mixed
    expect(result.current.shuffleOn).toBe(false);
  });

  it('loads playlists and clears the loading flag', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([player('media_player.kitchen')]);
    const { result } = renderHook(() => useMusic(getClient, true, { playerIds: ['media_player.kitchen'] }));
    await waitFor(() => expect(result.current.playlists).toHaveLength(1));
    expect(result.current.playlistsLoading).toBe(false);
  });

  it('playPlaylist plays on the selected speakers', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([player('media_player.kitchen')]);
    const { result } = renderHook(() =>
      useMusic(getClient, true, { playerIds: ['media_player.kitchen'], defaultPlayer: 'media_player.kitchen' }),
    );
    await waitFor(() => expect(result.current.selectedPlayerIds).toEqual(['media_player.kitchen']));
    await act(async () => {
      await result.current.playPlaylist('Cars');
    });
    expect(musicApi.playPlaylist).toHaveBeenCalledWith('Cars', ['media_player.kitchen']);
  });

  it('applies the default speaker once it arrives from async settings', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([player('media_player.kitchen')]);
    const { result, rerender } = renderHook(
      ({ dp }: { dp: string }) =>
        useMusic(getClient, true, { playerIds: ['media_player.kitchen'], defaultPlayer: dp }),
      { initialProps: { dp: '' } },
    );
    expect(result.current.selectedPlayerIds).toEqual([]);
    rerender({ dp: 'media_player.kitchen' });
    await waitFor(() => expect(result.current.selectedPlayerIds).toEqual(['media_player.kitchen']));
  });

  it('does not override the user\'s selection when the default arrives later', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([
      player('media_player.kitchen'),
      player('media_player.office'),
    ]);
    const { result, rerender } = renderHook(
      ({ dp }: { dp: string }) =>
        useMusic(getClient, true, {
          playerIds: ['media_player.kitchen', 'media_player.office'],
          defaultPlayer: dp,
        }),
      { initialProps: { dp: '' } },
    );
    act(() => result.current.toggleSpeaker('media_player.office'));
    expect(result.current.selectedPlayerIds).toEqual(['media_player.office']);
    rerender({ dp: 'media_player.kitchen' });
    expect(result.current.selectedPlayerIds).toEqual(['media_player.office']);
  });

  it('setShuffle writes to the selected speakers', async () => {
    vi.mocked(musicApi.getMediaPlayers).mockResolvedValue([player('media_player.kitchen')]);
    const { result } = renderHook(() =>
      useMusic(getClient, true, { playerIds: ['media_player.kitchen'], defaultPlayer: 'media_player.kitchen' }),
    );
    await waitFor(() => expect(result.current.selectedPlayerIds).toEqual(['media_player.kitchen']));
    await act(async () => {
      await result.current.setShuffle(true);
    });
    expect(musicApi.setShuffle).toHaveBeenCalledWith(['media_player.kitchen'], true);
  });
});
