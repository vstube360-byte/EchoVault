import { TrackRecord } from '../../types/music';

export interface AlbumGroup {
  name: string;
  artist: string;
  artworkUrl?: string;
  dominantColor: string;
  tracks: TrackRecord[];
  year?: number;
}

export interface ArtistGroup {
  name: string;
  artworkUrl?: string;
  dominantColor: string;
  tracks: TrackRecord[];
  albums: Set<string>;
}

export interface TrackMenuState {
  track: TrackRecord;
  top: number;
  left: number;
  openUp: boolean;
}
