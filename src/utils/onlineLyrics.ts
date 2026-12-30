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
    description: 'Community word-synced, line-synced & plain lyrics',
    supportsSync: true,
  },
  {
    id: 'netease',
    label: 'NetEase',
    description: 'Word-by-word YRC & global synced catalog',
    supportsSync: true,
  },
  {
    id: 'kugou',
    label: 'Kugou',
    description: 'Word-by-word KRC & synced LRC archive',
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
export const DEFAULT_PREFER_WORD_LYRICS = true;

const DEFAULT_SOURCE_STORAGE_KEY = 'echovault_default_lyrics_source_v1';
const AUTO_FALLBACK_STORAGE_KEY = 'echovault_lyrics_auto_fallback_v1';
const PREFER_WORD_LYRICS_STORAGE_KEY = 'echovault_prefer_word_lyrics_v1';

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

export function getPreferWordLyrics(): boolean {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PREFER_WORD_LYRICS;
    const saved = localStorage.getItem(PREFER_WORD_LYRICS_STORAGE_KEY);
    return saved === null ? DEFAULT_PREFER_WORD_LYRICS : saved !== 'false';
  } catch {
    return DEFAULT_PREFER_WORD_LYRICS;
  }
}

export function savePreferWordLyrics(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFER_WORD_LYRICS_STORAGE_KEY, String(enabled));
    }
  } catch {
    // Ignore storage errors
  }
}

const SKIPPED_LYRICS_SYNC_STORAGE_KEY = 'echovault_skipped_lyrics_sync_v1';

export function getSkippedLyricsSyncIds(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(SKIPPED_LYRICS_SYNC_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)));
  } catch {
    return [];
  }
}

export function saveSkippedLyricsSyncIds(ids: string[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const unique = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)));
      localStorage.setItem(SKIPPED_LYRICS_SYNC_STORAGE_KEY, JSON.stringify(unique));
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
  preferWordLyrics?: boolean;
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
  syncMode?: 'word' | 'line' | 'plain';
  wordSyncedLyrics?: string | null;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
  recognized?: RecognizedSongInfo;
  error?: string;
}

function cleanTextForDirectSearch(raw: string): string {
  return raw
    .replace(/\.[^.]+$/, '')
    .replace(/^\d{1,3}[\s._-]+(?=\p{L})/u, '')
    .replace(
      /\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|audio|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)\)/gi,
      ' '
    )
    .replace(/\[(?:official[^\]]*|lyrics?|\d{2,4}kbps|explicit|clean|hd|hq)\]/gi, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripFeaturedAndParens(raw: string): string {
  return raw
    .replace(/\((?:feat\.?|ft\.?|featuring|with)\s+[^)]*\)/gi, ' ')
    .replace(/\[(?:feat\.?|ft\.?|featuring|with)\s+[^\]]*\]/gi, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPrimaryArtist(rawArtist: string): string {
  const cleaned = rawArtist.trim();
  if (!cleaned) return '';
  const split = cleaned.split(/\s*(?:,|&|;|\/|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bx\b)\s*/i);
  return (split[0] || cleaned).trim();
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

async function fetchWithClientTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function hasClientEnhancedLrcWordTags(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  const matches = lrc.match(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g);
  return Boolean(matches && matches.length >= 3);
}

/**
 * Direct browser CORS lookup for LRCLIB and Lyrics.ovh.
 * Runs automatically when /api/lyrics/fetch is unavailable, times out, returns 5xx,
 * or if a cloud/Vercel IP gets rate-limited by an upstream lyrics provider.
 */
async function fetchDirectCorsFallback(
  track: TrackRecord,
  preferredSource: LyricsSourceId,
  sourceOnly: boolean,
  preferWordLyrics: boolean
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

  const simpleTitle = stripFeaturedAndParens(title) || title;
  const primaryArtist = getPrimaryArtist(artist) || artist;
  const dur = track.duration > 0 ? Math.round(track.duration) : undefined;
  const tryOrder: LyricsSourceId[] = sourceOnly
    ? preferredSource === 'lrclib' || preferredSource === 'lyricsovh'
      ? [preferredSource]
      : []
    : preferredSource === 'lyricsovh'
      ? ['lyricsovh', 'lrclib']
      : ['lrclib', 'lyricsovh'];

  const tried: LyricsSourceId[] = [];

  for (const source of tryOrder) {
    tried.push(source);

    if (source === 'lrclib') {
      type LrcClientRecord = {
        trackName?: string;
        artistName?: string;
        albumName?: string;
        duration?: number;
        instrumental?: boolean;
        syncedLyrics?: string | null;
        plainLyrics?: string | null;
      };
      let match: LrcClientRecord | null = null;

      const tryGet = async (t: string, a: string, includeDur: boolean) => {
        const params = new URLSearchParams({ track_name: t, artist_name: a });
        if (includeDur && dur) params.set('duration', String(dur));
        try {
          const r = await fetchWithClientTimeout(
            `https://lrclib.net/api/get?${params.toString()}`,
            { headers: { Accept: 'application/json' } },
            6500
          );
          if (r.ok) {
            const rec = (await r.json()) as LrcClientRecord;
            if (rec?.syncedLyrics || rec?.plainLyrics || rec?.instrumental) return rec;
          }
        } catch {
          // Ignore and continue
        }
        return null;
      };

      const trySearch = async (params: Record<string, string>) => {
        try {
          const r = await fetchWithClientTimeout(
            `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
            { headers: { Accept: 'application/json' } },
            6500
          );
          if (!r.ok) return null;
          const list = (await r.json()) as LrcClientRecord[];
          if (!Array.isArray(list)) return null;
          const usable = list.filter((x) => x?.syncedLyrics || x?.plainLyrics);
          usable.sort((a, b) => {
            const wa = hasClientEnhancedLrcWordTags(a.syncedLyrics) ? 0 : 1;
            const wb = hasClientEnhancedLrcWordTags(b.syncedLyrics) ? 0 : 1;
            if (wa !== wb) return wa - wb;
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
          return usable.length > 0 ? usable[0] : null;
        } catch {
          return null;
        }
      };

      if (artist) {
        match = (await tryGet(title, artist, true)) || (await tryGet(title, artist, false));
      }
      if (preferWordLyrics && match && !hasClientEnhancedLrcWordTags(match.syncedLyrics) && artist) {
        const wordHit = await trySearch({ track_name: title, artist_name: artist });
        if (
          wordHit &&
          hasClientEnhancedLrcWordTags(wordHit.syncedLyrics) &&
          (!dur || !wordHit.duration || Math.abs(wordHit.duration - dur) <= 10)
        ) {
          match = wordHit;
        }
      }
      if (!match && artist) {
        match = await trySearch({ track_name: title, artist_name: artist });
      }
      if (!match && primaryArtist && (simpleTitle !== title || primaryArtist !== artist)) {
        match =
          (await trySearch({ track_name: simpleTitle, artist_name: primaryArtist })) ||
          (await tryGet(simpleTitle, primaryArtist, false));
      }
      if (!match || (preferWordLyrics && !hasClientEnhancedLrcWordTags(match.syncedLyrics))) {
        const q = [primaryArtist || artist, simpleTitle || title].filter(Boolean).join(' ').trim();
        if (q) {
          const qHit = await trySearch({ q });
          if (qHit) {
            if (!match) {
              match = qHit;
            } else if (
              preferWordLyrics &&
              hasClientEnhancedLrcWordTags(qHit.syncedLyrics) &&
              (!dur || !qHit.duration || Math.abs(qHit.duration - dur) <= 10)
            ) {
              match = qHit;
            }
          }
        }
      }

      if (match?.syncedLyrics || match?.plainLyrics) {
        const hasWord = hasClientEnhancedLrcWordTags(match.syncedLyrics);
        return {
          found: true,
          source: 'LRCLIB',
          sourceId: 'lrclib',
          triedSources: tried,
          syncMode: hasWord ? 'word' : match.syncedLyrics ? 'line' : 'plain',
          wordSyncedLyrics: hasWord ? match.syncedLyrics ?? null : null,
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
      const pairs: Array<[string, string]> = [[artist, title]];
      if (primaryArtist !== artist || simpleTitle !== title) {
        pairs.push([primaryArtist, simpleTitle]);
      }
      for (const [a, t] of pairs) {
        if (!a || !t) continue;
        try {
          const r = await fetchWithClientTimeout(
            `https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`,
            { headers: { Accept: 'application/json' } },
            6500
          );
          if (r.ok) {
            const payload = (await r.json()) as { lyrics?: string };
            const text = (payload.lyrics || '')
              .replace(/\r\n/g, '\n')
              .replace(/^Paroles de la chanson .+?\n+/i, '')
              .trim();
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
          // Try next variant
        }
      }
    }
  }

  return {
    found: false,
    source: (tried.length > 0 ? tried : [preferredSource]).map(getLyricsSourceLabel).join(' / '),
    sourceId: preferredSource,
    triedSources: tried.length > 0 ? tried : [preferredSource],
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
  const preferWordLyrics =
    typeof options?.preferWordLyrics === 'boolean'
      ? options.preferWordLyrics
      : getPreferWordLyrics();

  let data: LyricsApiResponse | null = null;
  let shouldTryDirectCorsFallback = false;

  try {
    const res = await fetchWithClientTimeout(
      '/api/lyrics/fetch',
      {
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
          preferWordLyrics,
        }),
      },
      !sourceOnly ? 32_000 : 22_000
    );

    const contentType = res.headers.get('content-type') || '';
    if (
      res.status === 404 ||
      res.status === 405 ||
      res.status >= 500 ||
      !contentType.includes('application/json')
    ) {
      shouldTryDirectCorsFallback = true;
    } else {
      data = (await res.json().catch(() => null)) as LyricsApiResponse | null;
      if (!data || !res.ok) {
        shouldTryDirectCorsFallback = true;
      }
    }
  } catch {
    shouldTryDirectCorsFallback = true;
  }

  if (shouldTryDirectCorsFallback || !data) {
    data = await fetchDirectCorsFallback(track, preferredSource, sourceOnly, preferWordLyrics);
  } else if (
    !data.found &&
    !data.instrumental &&
    (!sourceOnly || preferredSource === 'lrclib' || preferredSource === 'lyricsovh')
  ) {
    // Last-mile browser IP rescue in case a cloud/Vercel IP was temporarily rate-limited
    const directRescue = await fetchDirectCorsFallback(
      track,
      preferredSource,
      sourceOnly,
      preferWordLyrics
    );
    if (directRescue.found) {
      data = directRescue;
    }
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
  const rawWord = data.wordSyncedLyrics?.trim() || '';
  const rawSynced = data.syncedLyrics?.trim() || '';
  const rawPlain = data.plainLyrics?.trim() || '';
  const targetDur = track.duration || data.recognized?.duration || 180;

  const detectExt = (raw: string): 'ttml' | 'yrc' | 'lrc' => {
    const trimmed = raw.trim();
    if (/^<(?:\?xml|tt\b)/i.test(trimmed)) return 'ttml';
    if (/^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(trimmed)) return 'yrc';
    return 'lrc';
  };

  const decodeEntities = (s: string) =>
    s
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'");

  const parseTtmlTimeMs = (val: string): number | null => {
    const parts = val.trim().split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return null;
    if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
    if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
    if (parts.length === 1) return Math.round(parts[0] * 1000);
    return null;
  };

  const parseSafeRaw = (raw: string): LyricRecord => {
    const ext = detectExt(raw);
    if (ext === 'ttml' && typeof DOMParser === 'undefined') {
      // Web Workers lack DOMParser — convert TTML word/line blocks into YRC/LRC
      const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
      const yrcRows: string[] = [];
      const lrcRows: string[] = [];
      let pm: RegExpExecArray | null;
      while ((pm = pRe.exec(raw)) !== null) {
        const attrs = pm[1];
        const inner = pm[2];
        const pBeginM = attrs.match(/\bbegin=["']([^"']+)["']/i);
        const pEndM = attrs.match(/\bend=["']([^"']+)["']/i);
        const pBeginMs = pBeginM ? parseTtmlTimeMs(pBeginM[1]) : null;
        const pEndMs = pEndM ? parseTtmlTimeMs(pEndM[1]) : null;
        if (pBeginMs === null) continue;
        const pDurMs = Math.max(100, pEndMs !== null ? pEndMs - pBeginMs : 2500);

        const spanRe = /<span\b([^>]*)>([^<]*)<\/span>/gi;
        const words: string[] = [];
        let sm: RegExpExecArray | null;
        while ((sm = spanRe.exec(inner)) !== null) {
          const sbM = sm[1].match(/\bbegin=["']([^"']+)["']/i);
          const seM = sm[1].match(/\bend=["']([^"']+)["']/i);
          const sb = sbM ? parseTtmlTimeMs(sbM[1]) : null;
          const se = seM ? parseTtmlTimeMs(seM[1]) : null;
          const txt = decodeEntities(sm[2]);
          if (sb !== null && txt) {
            const wd = Math.max(40, se !== null ? se - sb : 180);
            words.push(`(${sb},${wd},0)${txt} `);
          }
        }
        const plain = decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        if (words.length > 0) {
          yrcRows.push(`[${pBeginMs},${pDurMs}]${words.join('').trimEnd()}`);
        } else if (plain) {
          const mm = String(Math.floor(pBeginMs / 60000)).padStart(2, '0');
          const ss = String(Math.floor((pBeginMs % 60000) / 1000)).padStart(2, '0');
          const cc = String(Math.floor((pBeginMs % 1000) / 10)).padStart(2, '0');
          lrcRows.push(`[${mm}:${ss}.${cc}]${plain}`);
        }
      }
      if (yrcRows.length >= 3) {
        return parseLyricsFile(yrcRows.join('\n'), `${baseName}.yrc`, track.id, targetDur);
      }
      if (lrcRows.length >= 3) {
        return parseLyricsFile(lrcRows.join('\n'), `${baseName}.lrc`, track.id, targetDur);
      }
    }
    return parseLyricsFile(raw, `${baseName}.${ext}`, track.id, targetDur);
  };

  if (preferWordLyrics && rawWord) {
    lyric = parseSafeRaw(rawWord);
  } else if (rawSynced) {
    lyric = parseSafeRaw(rawSynced);
  } else if (rawWord) {
    lyric = parseSafeRaw(rawWord);
  } else if (rawPlain) {
    lyric = parseLyricsFile(rawPlain, `${baseName}.txt`, track.id, targetDur);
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
