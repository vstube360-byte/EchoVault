export type LyricFormat = 'ttml' | 'lrc' | 'yrc' | 'srt' | 'yaml' | 'txt' | 'synced';
export type LyricSyncMode = 'word' | 'line' | 'plain';

export type NavSection =
  | 'songs'
  | 'albums'
  | 'artists'
  | 'playlists'
  | 'recent'
  | 'storage'
  | 'trash';

export type RepeatMode = 'off' | 'all' | 'one';
export type SortKey = 'addedAt' | 'title' | 'artist' | 'album' | 'duration' | 'shuffle';
export type SortDirection = 'asc' | 'desc';

export type LyricsSourceId = 'lrclib' | 'netease' | 'kugou' | 'lyricsovh';

export interface LyricWord {
  text: string;
  startTime: number; // seconds
  endTime: number; // seconds
  joinWithNext?: boolean;
  isBackground?: boolean;
}

export interface LyricLine {
  id: string;
  startTime: number; // seconds (-1 for plain text lines)
  endTime: number; // seconds
  text: string;
  romanized?: string;
  backgroundText?: string;
  backgroundRomanized?: string;
  backgroundStartTime?: number;
  backgroundEndTime?: number;
  backgroundWords?: LyricWord[];
  isBackgroundOnly?: boolean;
  speaker?: string;
  words?: LyricWord[];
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
  duration: number; // seconds
  format: string; // MP3, WAV, M4A, OGG, FLAC
  mimeType: string;
  fileSize: number; // bytes
  fileName: string;
  artworkUrl?: string; // data URL or bundled asset path
  artworkBytes?: number;
  dominantColor: string;
  addedAt: number;
  playCount: number;
  lastPlayedAt?: number;
  isSample?: boolean;
  deletedAt?: number; // timestamp when moved to Recycle Bin
  source?: 'local' | 'youtube';
  youtubeVideoId?: string;
  youtubeMusicUrl?: string;
}

export interface AudioBlobRecord {
  id: string;
  blob: Blob;
  size: number;
}

export interface PlaylistRecord {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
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
