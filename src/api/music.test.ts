import { describe, it, expect, vi, beforeEach } from 'vitest';
import { playPlaylist, setShuffle, parseMediaPlayer } from './music';
import * as haRest from './ha-rest';

vi.mock('./ha-rest', () => ({
  callHaService: vi.fn(),
  haFetch: vi.fn(),
  hasToken: vi.fn(() => false),
}));

describe('playPlaylist', () => {
  beforeEach(() => vi.resetAllMocks());

  it('calls script.play_music_using_llm with the playlist name and selected speakers', async () => {
    await playPlaylist('Christmas Mix', ['media_player.kitchen_jarvis_speaker']);
    expect(haRest.callHaService).toHaveBeenCalledWith('script', 'play_music_using_llm', {
      media_type: 'playlist',
      media_id: 'Christmas Mix',
      artist: '',
      album: '',
      media_description: 'Christmas Mix',
      media_player: ['media_player.kitchen_jarvis_speaker'],
    });
  });

  it('does nothing when no speakers are selected', async () => {
    await playPlaylist('Christmas Mix', []);
    expect(haRest.callHaService).not.toHaveBeenCalled();
  });
});

describe('setShuffle', () => {
  beforeEach(() => vi.resetAllMocks());

  it('calls script.shuffle_music with the players and the flag', async () => {
    await setShuffle(['media_player.a', 'media_player.b'], true);
    expect(haRest.callHaService).toHaveBeenCalledWith('script', 'shuffle_music', {
      media_player: ['media_player.a', 'media_player.b'],
      shuffle: true,
    });
  });

  it('does nothing when no speakers are selected', async () => {
    await setShuffle([], false);
    expect(haRest.callHaService).not.toHaveBeenCalled();
  });
});

describe('parseMediaPlayer', () => {
  it('maps the shuffle attribute onto the player', () => {
    const player = parseMediaPlayer({
      entity_id: 'media_player.a',
      state: 'playing',
      attributes: { shuffle: true },
    });
    expect(player.shuffle).toBe(true);
  });
});
