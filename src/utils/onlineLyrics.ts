import { LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { parseLyricsFile } from './lyricsParser';
import { enrichLyricRomanization } from './romanize';

export interface LyricsSourceOption {
  id: LyricsSourceId;
  label: string;
  description: string;
  supportsSync: boolean;
}

export const LYRICS_SOURCES: readonly LyricsSourceOption[] = [
  {
    id: 'lrclib',
    label: 'LRCLIB',
    description: 'Community synced & plain lyrics',
    supportsSync: true,
  },
  {
    id: 'netease',
    label: 'NetEase',
    description: 'Global, pop & Asian synced catalog',
    supportsSync: true,
  },
  {
    id: 'kugou',
    label: 'Kugou',
    description: 'Large synced LRC archive',
    supportsSync: true,
  },
  {
    id: 'lyricsovh',
    label: 'Lyrics.ovh',
    description: 'Plain-text lyrics fallback',
    supportsSync: false,
  },
] as const;

export const DEFAULT_LYRICS_SOURCE: LyricsSourceId = 'lrclib';

const DEFAULT_SOURCE_STORAGE_KEY = 'echovault_default_lyrics_source_v1';
const AUTO_FALLBACK_STORAGE_KEY = 'echovault_lyrics_auto_fallback_v1';

export function isValidLyricsSourceId(value: unknown): value is LyricsSourceId {
  return (
    value === 'lrclib' ||
    value === 'netease' ||
    value === 'kugou' ||
    value === 'lyricsovh'
  );
}

export function getLyricsSourceLabel(sourceId: LyricsSourceId): string {
  return LYRICS_SOURCES.find((s) => s.id === sourceId)?.label ?? 'LRCLIB';
}

export function getDefaultLyricsSource(): LyricsSourceId {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_LYRICS_SOURCE;
    const saved = localStorage.getItem(DEFAULT_SOURCE_STORAGE_KEY);
    return isValidLyricsSourceId(saved) ? saved : DEFAULT_LYRICS_SOURCE;
  } catch {
    return DEFAULT_LYRICS_SOURCE;
  }
}

export function saveDefaultLyricsSource(sourceId: LyricsSourceId): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEFAULT_SOURCE_STORAGE_KEY, sourceId);
    }
  } catch {
    // Ignore private mode / quota restrictions
  }
}

export function getLyricsAutoFallback(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    return localStorage.getItem(AUTO_FALLBACK_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveLyricsAutoFallback(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_FALLBACK_STORAGE_KEY, String(enabled));
    }
  } catch {
    // Ignore storage errors
  }
}

export interface RecognizedSongInfo {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  artworkUrl?: string;
}

export interface OnlineLyricsFetchOptions {
  preferredSource?: LyricsSourceId;
  sourceOnly?: boolean;
}

export interface OnlineLyricsResult {
  found: boolean;
  lyric: LyricRecord | null;
  source: string;
  sourceId: LyricsSourceId;
  triedSources: LyricsSourceId[];
  instrumental: boolean;
  recognized?: RecognizedSongInfo;
}

interface LyricsApiResponse {
  found?: boolean;
  source?: string;
  sourceId?: LyricsSourceId;
  triedSources?: LyricsSourceId[];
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

function extractCleanTitleArtist(track: TrackRecord): { title: string; artist: string } {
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
  return { title, artist };
}

/**
 * Direct browser CORS fallback for LRCLIB or Lyrics.ovh if the backend /api/lyrics/fetch
 * endpoint is unavailable (e.g., on static hosting or while edge functions are warming).
 */
async function fetchDirectCorsFallback(
  track: TrackRecord,
  preferredSource: LyricsSourceId,
  sourceOnly: boolean
): Promise<LyricsApiResponse> {
  const { title, artist } = extractCleanTitleArtist(track);
  if (!title) {
    return {
      found: false,
      source: getLyricsSourceLabel(preferredSource),
      sourceId: preferredSource,
      triedSources: [preferredSource],
    };
  }

  const dur = track.duration > 0 ? Math.round(track.duration) : undefined;
  const tryOrder: LyricsSourceId[] = sourceOnly
    ? [preferredSource]
    : preferredSource === 'lyricsovh'
      ? ['lyricsovh', 'lrclib']
      : ['lrclib', 'lyricsovh'];

  const tried: LyricsSourceId[] = [];

  for (const source of tryOrder) {
    tried.push(source);

    if (source === 'lrclib') {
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

      if (match?.syncedLyrics || match?.plainLyrics) {
        return {
          found: true,
          source: 'LRCLIB',
          sourceId: 'lrclib',
          triedSources: tried,
          syncedLyrics: match.syncedLyrics ?? null,
          plainLyrics: match.plainLyrics ?? null,
          instrumental: Boolean(match.instrumental),
          recognized: {
            title: match.trackName || title,
            artist: match.artistName || artist || 'Unknown Artist',
            album: match.albumName,
            duration: match.duration || dur,
          },
        };
      }
    }

    if (source === 'lyricsovh' && artist) {
      try {
        const r = await fetch(
          `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`
        );
        if (r.ok) {
          const payload = (await r.json()) as { lyrics?: string };
          const text = (payload.lyrics || '').replace(/\r\n/g, '\n').trim();
          if (text.split('\n').filter((l) => l.trim().length > 0).length >= 3) {
            return {
              found: true,
              source: 'Lyrics.ovh',
              sourceId: 'lyricsovh',
              triedSources: tried,
              syncedLyrics: null,
              plainLyrics: text,
              instrumental: false,
              recognized: {
                title,
                artist,
                duration: dur,
              },
            };
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  return {
    found: false,
    source: tried.map(getLyricsSourceLabel).join(' / '),
    sourceId: preferredSource,
    triedSources: tried,
    instrumental: false,
    recognized: {
      title,
      artist: artist || 'Unknown Artist',
      duration: dur,
    },
  };
}

export async function fetchOnlineLyricsForTrack(
  track: TrackRecord,
  options?: OnlineLyricsFetchOptions
): Promise<OnlineLyricsResult> {
  const preferredSource =
    options?.preferredSource && isValidLyricsSourceId(options.preferredSource)
      ? options.preferredSource
      : getDefaultLyricsSource();
  const sourceOnly = Boolean(options?.sourceOnly);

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
        preferredSource,
        sourceOnly,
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
    data = await fetchDirectCorsFallback(track, preferredSource, sourceOnly);
  }

  const resolvedSourceId: LyricsSourceId = isValidLyricsSourceId(data.sourceId)
    ? data.sourceId
    : preferredSource;
  const resolvedSourceLabel = data.source || getLyricsSourceLabel(resolvedSourceId);
  const triedSources: LyricsSourceId[] = Array.isArray(data.triedSources)
    ? data.triedSources.filter(isValidLyricsSourceId)
    : [resolvedSourceId];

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
    lyric = {
      ...lyric,
      source: resolvedSourceLabel,
      sourceId: resolvedSourceId,
    };
    lyric = await enrichLyricRomanization(lyric);
  }

  return {
    found: Boolean(data.found && lyric),
    lyric,
    source: resolvedSourceLabel,
    sourceId: resolvedSourceId,
    triedSources,
    instrumental: Boolean(data.instrumental),
    recognized: data.recognized,
  };
}
