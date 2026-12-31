import { isOfficialYouTubeImageUrl, upgradeYouTubeArtworkUrl } from './mediaArt.js';

export interface YouTubeMusicTrackResult {
  id: string;
  title: string;
  artists: string[];
  album: string;
  durationSec: number;
  plays: string | null;
  explicit: boolean;
  artworkUrl: string | null;
  thumbUrl: string | null;
  musicUrl: string;
}

export interface YouTubeMusicSearchResponse {
  query: string;
  tracks: YouTubeMusicTrackResult[];
  cached?: boolean;
  error?: string;
}

interface YtRun {
  text?: string;
}

interface YtThumb {
  url?: string;
  width?: number;
  height?: number;
}

export interface RawYtMusicItem {
  playlistItemData?: { videoId?: string };
  overlay?: {
    musicItemThumbnailOverlayRenderer?: {
      content?: {
        musicPlayButtonRenderer?: {
          playNavigationEndpoint?: {
            watchEndpoint?: { videoId?: string };
          };
        };
      };
    };
  };
  flexColumns?: Array<{
    musicResponsiveListItemFlexColumnRenderer?: {
      text?: { runs?: YtRun[] };
    };
  }>;
  thumbnail?: {
    musicThumbnailRenderer?: {
      thumbnail?: { thumbnails?: YtThumb[] };
    };
  };
  badges?: Array<{
    musicInlineBadgeRenderer?: {
      accessibilityData?: {
        accessibilityData?: { label?: string };
      };
    };
  }>;
}

const REQUEST_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 80;
const SONGS_SEARCH_PARAMS = 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D';

const searchCache = new Map<string, { expiresAt: number; tracks: YouTubeMusicTrackResult[] }>();

function getCached(key: string): YouTubeMusicTrackResult[] | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return entry.tracks;
}

function setCached(key: string, tracks: YouTubeMusicTrackResult[]): void {
  if (searchCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, tracks });
}

export function sanitizeYouTubeMusicUrl(videoId: unknown): string | null {
  if (typeof videoId !== 'string') return null;
  const trimmed = videoId.trim();
  if (!/^[A-Za-z0-9_-]{8,16}$/.test(trimmed)) return null;
  return `https://music.youtube.com/watch?v=${trimmed}`;
}

export function parseDurationText(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(trimmed)) return 0;
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function runsToText(runs?: YtRun[]): string {
  if (!Array.isArray(runs)) return '';
  return runs.map((r) => r.text || '').join('').trim();
}

const ITEM_TYPE_PREFIXES = new Set(['song', 'video', 'single', 'album', 'ep', 'podcast', 'episode']);

export function formatYtMusicSongItem(raw: RawYtMusicItem): YouTubeMusicTrackResult | null {
  const videoId =
    raw.playlistItemData?.videoId ||
    raw.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    '';

  const musicUrl = sanitizeYouTubeMusicUrl(videoId);
  if (!musicUrl) return null;

  const cols = (Array.isArray(raw.flexColumns) ? raw.flexColumns : []).map((c) =>
    runsToText(c?.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
  );
  const title = (cols[0] || '').trim();
  if (!title) return null;

  const subtitleParts = (cols[1] || '')
    .split(/\s*•\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (subtitleParts.length > 0 && ITEM_TYPE_PREFIXES.has(subtitleParts[0].toLowerCase())) {
    subtitleParts.shift();
  }

  let durationSec = 0;
  if (subtitleParts.length > 0) {
    const parsedDur = parseDurationText(subtitleParts[subtitleParts.length - 1]);
    if (parsedDur > 0) {
      durationSec = parsedDur;
      subtitleParts.pop();
    }
  }

  const artistText = subtitleParts[0] || 'Unknown Artist';
  const albumText = subtitleParts.slice(1).join(' · ');

  const rawPlays = (cols[2] || '').trim();
  const plays = rawPlays && /play|view/i.test(rawPlays) ? rawPlays : null;

  const thumbs = raw.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
  const rawThumb = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || '';
  let artworkUrl: string | null = null;
  let thumbUrl: string | null = null;
  if (rawThumb && isOfficialYouTubeImageUrl(rawThumb)) {
    const hiRes = upgradeYouTubeArtworkUrl(rawThumb, 640, false);
    const smRes = upgradeYouTubeArtworkUrl(rawThumb, 160, false);
    artworkUrl = isOfficialYouTubeImageUrl(hiRes) ? hiRes : rawThumb;
    thumbUrl = isOfficialYouTubeImageUrl(smRes) ? smRes : artworkUrl;
  }

  const explicit = (Array.isArray(raw.badges) ? raw.badges : []).some((b) =>
    /explicit/i.test(b?.musicInlineBadgeRenderer?.accessibilityData?.accessibilityData?.label || '')
  );

  return {
    id: videoId.trim(),
    title,
    artists: [artistText],
    album: albumText,
    durationSec,
    plays,
    explicit,
    artworkUrl,
    thumbUrl,
    musicUrl,
  };
}

/**
 * Searches official YouTube Music public catalog metadata (key-free, zero cost).
 * Returns song info, official cover artwork, and direct YouTube Music links only.
 * Does not download or extract audio streams.
 */
export async function searchYouTubeMusicCatalog(input: Record<string, unknown>): Promise<{
  status: number;
  body: YouTubeMusicSearchResponse;
}> {
  const rawQuery =
    typeof input.q === 'string' ? input.q : typeof input.query === 'string' ? input.query : '';
  const query = rawQuery.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!query) {
    return {
      status: 400,
      body: {
        query: '',
        tracks: [],
        error: 'Enter a song, artist, or album to search.',
      },
    };
  }

  const rawLimit = Number(input.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.round(rawLimit))) : 12;
  const cacheKey = `${query.toLowerCase()}::${limit}`;
  const cachedTracks = getCached(cacheKey);
  if (cachedTracks) {
    return {
      status: 200,
      body: { query, tracks: cachedTracks, cached: true },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241201.01.00',
            hl: 'en',
            gl: 'US',
          },
        },
        query,
        params: SONGS_SEARCH_PARAMS,
      }),
    });

    if (!res.ok) {
      return {
        status: res.status === 429 ? 429 : 502,
        body: {
          query,
          tracks: [],
          error:
            res.status === 429
              ? 'Too many searches right now. Please wait a moment and try again.'
              : 'YouTube Music search failed. Please try again.',
        },
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    const tracks: YouTubeMusicTrackResult[] = [];
    const seen = new Set<string>();
    let visited = 0;

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object' || tracks.length >= limit || visited > 3000) return;
      visited++;
      if (Array.isArray(node)) {
        for (const item of node) {
          walk(item);
          if (tracks.length >= limit) return;
        }
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.musicResponsiveListItemRenderer) {
        const formatted = formatYtMusicSongItem(
          record.musicResponsiveListItemRenderer as RawYtMusicItem
        );
        if (formatted && !seen.has(formatted.id)) {
          seen.add(formatted.id);
          tracks.push(formatted);
        }
        return;
      }
      for (const value of Object.values(record)) {
        walk(value);
        if (tracks.length >= limit) return;
      }
    };

    walk(data);
    if (tracks.length > 0) {
      setCached(cacheKey, tracks);
    }

    return {
      status: 200,
      body: { query, tracks },
    };
  } catch {
    return {
      status: 502,
      body: {
        query,
        tracks: [],
        error: 'Network error while searching YouTube Music.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
