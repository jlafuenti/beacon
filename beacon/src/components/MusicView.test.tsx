import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MusicView } from './MusicView';
import type { Playlist } from '../types/music';

const PLAYLISTS: Playlist[] = [
  { uri: 'library://playlist/31', name: 'Cars', image: 'http://art/31' },
  { uri: 'library://playlist/27', name: 'Fresh', image: null },
];

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    activePlayer: null,
    onPlay: vi.fn(),
    onPause: vi.fn(),
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onSetVolume: vi.fn(),
    speakers: [
      { entity_id: 'media_player.kitchen', name: 'Kitchen', selected: true },
      { entity_id: 'media_player.office', name: 'Office', selected: false },
    ],
    onToggleSpeaker: vi.fn(),
    shuffleOn: false,
    onSetShuffle: vi.fn(),
    playlists: PLAYLISTS,
    playlistsLoading: false,
    onRefreshPlaylists: vi.fn(),
    onPlayPlaylist: vi.fn(),
    ...overrides,
  };
}

describe('MusicView — browse layout', () => {
  it('renders a tile for each playlist', () => {
    render(<MusicView {...(makeProps() as never)} />);
    expect(screen.getByRole('button', { name: /Cars/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Fresh/ })).toBeTruthy();
  });

  it('renders a placeholder (no <img>) for a playlist with no art', () => {
    render(<MusicView {...(makeProps() as never)} />);
    const freshTile = screen.getByRole('button', { name: /Fresh/ });
    expect(within(freshTile).queryByRole('img')).toBeNull();
    expect(freshTile.querySelector('img')).toBeNull();
  });

  it('clicking a playlist tile plays it by name', () => {
    const onPlayPlaylist = vi.fn();
    render(<MusicView {...(makeProps({ onPlayPlaylist }) as never)} />);
    fireEvent.click(screen.getByRole('button', { name: /Cars/ }));
    expect(onPlayPlaylist).toHaveBeenCalledWith('Cars');
  });

  it('a speaker chip reflects selection and toggles it', () => {
    const onToggleSpeaker = vi.fn();
    render(<MusicView {...(makeProps({ onToggleSpeaker }) as never)} />);
    const office = screen.getByRole('button', { name: 'Office' });
    expect(office.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(office);
    expect(onToggleSpeaker).toHaveBeenCalledWith('media_player.office');
  });

  it('the shuffle control reflects state and toggles it', () => {
    const onSetShuffle = vi.fn();
    render(<MusicView {...(makeProps({ shuffleOn: true, onSetShuffle }) as never)} />);
    const shuffle = screen.getByRole('button', { name: /Shuffle/ });
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(shuffle);
    expect(onSetShuffle).toHaveBeenCalledWith(false);
  });

  it('disables playlist tiles when no speaker is selected', () => {
    const onPlayPlaylist = vi.fn();
    const props = makeProps({
      onPlayPlaylist,
      speakers: [
        { entity_id: 'media_player.kitchen', name: 'Kitchen', selected: false },
        { entity_id: 'media_player.office', name: 'Office', selected: false },
      ],
    });
    render(<MusicView {...(props as never)} />);
    const cars = screen.getByRole('button', { name: /Cars/ }) as HTMLButtonElement;
    expect(cars.disabled).toBe(true);
    fireEvent.click(cars);
    expect(onPlayPlaylist).not.toHaveBeenCalled();
  });
});
