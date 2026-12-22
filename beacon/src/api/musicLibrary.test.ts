import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchPlaylists } from './musicLibrary';
import * as haRest from './ha-rest';

vi.mock('./ha-rest', () => ({ callHaService: vi.fn() }));

describe('fetchPlaylists', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('maps service_response items to Playlist[]', async () => {
    vi.mocked(haRest.callHaService).mockResolvedValue({
      service_response: {
        items: [
          { uri: 'library://playlist/51', name: 'Christmas Mix', image: 'http://art/51' },
          { uri: 'library://playlist/27', name: 'Fresh', image: null },
        ],
      },
    });

    const result = await fetchPlaylists();

    expect(result).toEqual([
      { uri: 'library://playlist/51', name: 'Christmas Mix', image: 'http://art/51' },
      { uri: 'library://playlist/27', name: 'Fresh', image: null },
    ]);
  });

  it('queries music_assistant.get_library for playlists by name with return_response', async () => {
    vi.mocked(haRest.callHaService).mockResolvedValue({ service_response: { items: [] } });

    await fetchPlaylists();

    expect(haRest.callHaService).toHaveBeenCalledWith(
      'music_assistant',
      'get_library',
      expect.objectContaining({ media_type: 'playlist', order_by: 'name' }),
      true,
    );
  });

  it('returns [] when the service call throws', async () => {
    vi.mocked(haRest.callHaService).mockRejectedValue(new Error('network down'));

    expect(await fetchPlaylists()).toEqual([]);
  });

  it('returns [] when service_response is missing', async () => {
    vi.mocked(haRest.callHaService).mockResolvedValue({});

    expect(await fetchPlaylists()).toEqual([]);
  });
});
