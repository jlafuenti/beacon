import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchPlaylists } from './musicLibrary';
import * as haRest from './ha-rest';
import { isAddOn } from '../utils/ha-env';

vi.mock('./ha-rest', () => ({ callHaService: vi.fn() }));
vi.mock('../utils/ha-env', () => ({ isAddOn: vi.fn(), getIngressBasePath: () => '/ingress' }));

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

  it.each([
    [true, 'http', '/ingress/beacon-music-art/ID'],
    [false, 'http', 'http://192.168.6.182:8095/imageproxy/ID?size=0'],
    [true, 'https', 'https://yt3.example/ID=s576'],
  ])('add-on mode %s: resolves a %s cover', async (addOn, scheme, expected) => {
    const id = 'ab'.repeat(32);
    vi.mocked(isAddOn).mockReturnValue(addOn);
    const image = scheme === 'http'
      ? `http://192.168.6.182:8095/imageproxy/${id}?size=0`
      : `https://yt3.example/${id}=s576`;
    vi.mocked(haRest.callHaService).mockResolvedValue({
      service_response: { items: [{ uri: 'library://playlist/26', name: 'All Music', image }] },
    });

    expect((await fetchPlaylists())[0].image).toBe(expected.replace('ID', id));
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
