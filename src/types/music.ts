export type NavSection =
  | 'songs'
  | 'albums'
  | 'artists'
  | 'recent'
  | 'favorites'
  | 'trash'
  | 'storage';

export type SortKey = 'addedAt' | 'title' | 'artist' | 'album' | 'duration' | 'shuffle';
export type SortDirection = 'asc' | 'desc';
export type RepeatMode = 'off' | 'all' | 'one';

export type LyricFormat = 'ttml' | 'lrc' | 'yrc' | 'srt' | 'yaml' | 'txt' | 'synced';
export type LyricSyncMode = 'word' | 'line' | 'plain';
export type LyricsSourceId = 'lrclib' | 'netease' | 'kugou' | 'lyricsovh';

export interface LyricWord {
  text: string;
  startTime: number; // seconds
  endTime: number;   // seconds
  /** True when this syllable connects directly to the next token with no space (e.g. "beau" + "ti" + "ful" or CJK characters) */
  joinWithNext?: boolean;
  /** True when this token belongs to secondary / background vocals */
  isBackground?: boolean;
}

export interface LyricLine {
  id: string;
  startTime: number; // seconds
  endTime: number;   // seconds
  text: string;
  romanized?: string;
  words?: LyricWord[];
  speaker?: string;
  /** Secondary / background vocal phrase (e.g. TTML ttm:role="x-bg" or parenthetical ad-libs) */
  backgroundText?: string;
  backgroundRomanized?: string;
  backgroundWords?: LyricWord[];
  backgroundStartTime?: number;
  backgroundEndTime?: number;
  /** True when the entire line represents a background vocal phrase */
  isBackgroundOnly?: boolean;
}

export interface LyricRecord {
  trackId: string;
  format: LyricFormat;
  syncMode: LyricSyncMode;
  offsetMs: number;
  fileName: string;
  rawSize: number;
  updatedAt: number;
  source?: string;
  sourceId?: LyricsSourceId;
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
  browserUsage?: number;
  browserQuota?: number;
  persisted?: boolean;
}
