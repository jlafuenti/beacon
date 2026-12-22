import { callHaService } from './ha-rest';
import { Playlist } from '../types/music';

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
    return items.map((i) => ({ uri: i.uri, name: i.name, image: i.image ?? null }));
  } catch {
    return [];
  }
}
