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

interface LyricsApiResponse {
  found?: boolean;
  source?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
  recognized?: RecognizedSongInfo;
  error?: string;
}

function cleanTextForDirectSearch(raw: string): string {
  return raw
    .replace(/\.[^.]+$/, '')
    .replace(/^\d{1,3}[\s._-]+(?=[A-Za-z])/, '')
    .replace(
      /\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|audio|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)\)/gi,
      ' '
    )
    .replace(/\[(?:official[^\]]*|lyrics?|\d{2,4}kbps|explicit|clean|hd|hq)\]/gi, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Direct browser CORS fallback to LRCLIB if the backend /api/lyrics/fetch endpoint
 * is unavailable (e.g., on static hosting or while edge functions are warming).
 */
async function fetchDirectFromLrcLibCors(track: TrackRecord): Promise<LyricsApiResponse> {
  let title = cleanTextForDirectSearch(track.title || track.fileName || '');
  let artist = (track.artist || '').trim();
  if (!artist || /^unknown(\s+artist)?$/i.test(artist)) {
    artist = '';
    const parts = title.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      artist = parts[0].trim();
      title = parts.slice(1).join(' - ').trim();
    }
  } else {
    artist = cleanTextForDirectSearch(artist);
  }

  if (!title) return { found: false, source: 'LRCLIB' };

  const dur = track.duration > 0 ? Math.round(track.duration) : undefined;
  let match: {
    trackName?: string;
    artistName?: string;
    albumName?: string;
    duration?: number;
    instrumental?: boolean;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
  } | null = null;

  if (artist) {
    const getParams = new URLSearchParams({
      track_name: title,
      artist_name: artist,
    });
    if (dur) getParams.set('duration', String(dur));
    try {
      const r = await fetch(`https://lrclib.net/api/get?${getParams.toString()}`);
      if (r.ok) {
        const rec = await r.json();
        if (rec?.syncedLyrics || rec?.plainLyrics || rec?.instrumental) match = rec;
      }
    } catch {
      // Ignore network hiccup and fall back to search
    }
  }

  if (!match) {
    const q = [artist, title].filter(Boolean).join(' ').trim();
    const searchParams = new URLSearchParams(
      artist ? { track_name: title, artist_name: artist } : { q }
    );
    try {
      const r = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`);
      if (r.ok) {
        const list = await r.json();
        if (Array.isArray(list)) {
          const usable = list.filter((x) => x?.syncedLyrics || x?.plainLyrics);
          usable.sort((a, b) => {
            const sa = a.syncedLyrics ? 0 : 1;
            const sb = b.syncedLyrics ? 0 : 1;
            if (sa !== sb) return sa - sb;
            if (dur) {
              const da = a.duration ? Math.abs(a.duration - dur) : 999;
              const db = b.duration ? Math.abs(b.duration - dur) : 999;
              return da - db;
            }
            return 0;
          });
          if (usable.length > 0) match = usable[0];
        }
      }
    } catch {
      // Ignore
    }
  }

  return {
    found: Boolean(match?.syncedLyrics || match?.plainLyrics),
    source: 'LRCLIB',
    syncedLyrics: match?.syncedLyrics ?? null,
    plainLyrics: match?.plainLyrics ?? null,
    instrumental: Boolean(match?.instrumental),
    recognized: {
      title: match?.trackName || title,
      artist: match?.artistName || artist || 'Unknown Artist',
      album: match?.albumName,
      duration: match?.duration || dur,
    },
  };
}

export async function fetchOnlineLyricsForTrack(
  track: TrackRecord
): Promise<OnlineLyricsResult> {
  let data: LyricsApiResponse | null = null;
  let shouldTryDirectCorsFallback = false;

  try {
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

    const contentType = res.headers.get('content-type') || '';
    if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
      shouldTryDirectCorsFallback = true;
    } else {
      data = (await res.json().catch(() => ({}))) as LyricsApiResponse;
      if (!res.ok) {
        throw new Error(data.error || `Lyrics lookup failed (${res.status}).`);
      }
    }
  } catch (err) {
    if (err instanceof Error && !err.message.startsWith('Lyrics lookup failed')) {
      shouldTryDirectCorsFallback = true;
    } else if (!shouldTryDirectCorsFallback) {
      throw err;
    }
  }

  if (shouldTryDirectCorsFallback || !data) {
    data = await fetchDirectFromLrcLibCors(track);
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
