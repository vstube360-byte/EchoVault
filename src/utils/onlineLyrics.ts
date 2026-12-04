import { LyricRecord, TrackRecord } from '../types/music';
import { parseLyricsFile } from './lyricsParser';
import { enrichLyricRomanization } from './romanize';

export interface RecognizedSongInfo {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  artworkUrl?: string;
}

export interface OnlineLyricsResult {
  found: boolean;
  lyric: LyricRecord | null;
  source: string;
  instrumental: boolean;
  recognized?: RecognizedSongInfo;
}

export async function fetchOnlineLyricsForTrack(
  track: TrackRecord
): Promise<OnlineLyricsResult> {
  const res = await fetch('/api/lyrics/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      fileName: track.fileName,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    found?: boolean;
    source?: string;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
    instrumental?: boolean;
    recognized?: RecognizedSongInfo;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Lyrics lookup failed (${res.status}).`);
  }

  const baseName =
    (data.recognized?.title || track.title || 'lyrics')
      .replace(/[^\w\s-]/g, '')
      .trim() || 'lyrics';

  let lyric: LyricRecord | null = null;
  if (data.syncedLyrics && data.syncedLyrics.trim()) {
    lyric = parseLyricsFile(
      data.syncedLyrics,
      `${baseName}.lrc`,
      track.id,
      track.duration || data.recognized?.duration || 180
    );
  } else if (data.plainLyrics && data.plainLyrics.trim()) {
    lyric = parseLyricsFile(
      data.plainLyrics,
      `${baseName}.txt`,
      track.id,
      track.duration || data.recognized?.duration || 180
    );
  }

  if (lyric) {
    lyric = await enrichLyricRomanization(lyric);
  }

  return {
    found: Boolean(data.found && lyric),
    lyric,
    source: data.source || 'LRCLIB',
    instrumental: Boolean(data.instrumental),
    recognized: data.recognized,
  };
}
