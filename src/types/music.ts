export type NavSection =
  | 'songs'
  | 'albums'
  | 'artists'
  | 'playlists'
  | 'recent'
  | 'favorites'
  | 'trash'
  | 'storage';

export type SortKey = 'addedAt' | 'title' | 'artist' | 'album' | 'duration' | 'shuffle';
export type SortDirection = 'asc' | 'desc';
export type RepeatMode = 'off' | 'all' | 'one';

export type LyricFormat = 'ttml' | 'lrc' | 'srt' | 'txt' | 'synced';
export type LyricSyncMode = 'word' | 'line' | 'plain';

export interface LyricWord {
  text: string;
  startTime: number; // seconds
  endTime: number;   // seconds
}

export interface LyricLine {
  id: string;
  startTime: number; // seconds
  endTime: number;   // seconds
  text: string;
  romanized?: string;
  words?: LyricWord[];
  speaker?: string;
}

export interface LyricRecord {
  trackId: string;
  format: LyricFormat;
  syncMode: LyricSyncMode;
  offsetMs: number;
  fileName: string;
  rawSize: number;
  updatedAt: number;
  lines: LyricLine[];
  metadata?: {
    title?: string;
    artist?: string;
    album?: string;
  };
}

export interface TrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre?: string;
  year?: number;
  duration: number;
  format: string;
  mimeType: string;
  fileSize: number;
  fileName: string;
  artworkUrl?: string;
  artworkBytes?: number;
  dominantColor: string;
  addedAt: number;
  lastPlayedAt?: number;
  playCount: number;
  isFavorite: boolean;
  isSample?: boolean;
  deletedAt?: number;
}

export interface AudioBlobRecord {
  id: string;
  blob: Blob;
  size: number;
}

export interface BeatAnimationTrack {
  trackId: string;
  fps: number;
  duration: number;
  frameCount: number;
  stride: number;
  data: Uint8Array;
  updatedAt: number;
}

export interface PlaylistRecord {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SpotifyLikedTrack {
  id: string;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  durationMs: number;
  addedAt: string;
  artworkUrl?: string;
  spotifyUrl?: string;
  isrc?: string;
}

export interface SpotifySyncMeta {
  displayName?: string;
  avatarUrl?: string;
  lastSyncedAt: number;
  totalCount: number;
  source: 'oauth' | 'import';
}

export interface StorageBreakdown {
  audioBytes: number;
  artworkBytes: number;
  lyricsBytes: number;
  metadataBytes: number;
  totalVaultBytes: number;
  trackCount: number;
  lyricCount: number;
  playlistCount: number;
  browserUsage?: number;
  browserQuota?: number;
  persisted?: boolean;
}
