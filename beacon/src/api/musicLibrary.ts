import { callHaService } from './ha-rest';
import { Playlist } from '../types/music';
import { isAddOn, getIngressBasePath } from '../utils/ha-env';

/**
 * Music Assistant config entry id — the same constant
 * `script.play_music_using_llm` hardcodes. If Music Assistant is ever
 * reinstalled this must be updated to match the new config entry.
 */
const CONFIG_ENTRY_ID = '01JK3YH19VSFJFCBTT5504H8MG';

interface LibraryItem {
  uri: string;
  name: string;
  image: string | null;
}

/**
 * Music Assistant returns its own covers as plain-http imageproxy URLs, which
 * the browser blocks when Beacon is open over https. In add-on mode the
 * add-on server fetches those covers (see server.js, Lafuenti fork); any
 * other URL is used as is.
 */
function playlistImageUrl(image: string | null | undefined): string | null {
  if (!image) return null;
  const id = /^http:\/\/[^/]+\/imageproxy\/([0-9a-f]{64})(?:\?|$)/i.exec(image)?.[1];
  return id && isAddOn() ? `${getIngressBasePath()}/beacon-music-art/${id}` : image;
}

/**
 * Fetch all Music Assistant playlists from the library, ordered by name.
 * Resolves to [] on any error or missing response, so the caller can render
 * an empty state rather than crash.
 */
export async function fetchPlaylists(): Promise<Playlist[]> {
  try {
    const result = (await callHaService(
      'music_assistant',
      'get_library',
      { config_entry_id: CONFIG_ENTRY_ID, media_type: 'playlist', order_by: 'name', limit: 100 },
      true,
    )) as { service_response?: { items?: LibraryItem[] } };

    const items = result?.service_response?.items;
    if (!items) return [];
    return items.map((i) => ({ uri: i.uri, name: i.name, image: playlistImageUrl(i.image) }));
  } catch {
    return [];
  }
}
