import JSZip from 'jszip';
import { deleteMetaFlag, getCachedMetaJson, setCachedMetaJson } from '../db/vaultDb';
import { LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { pickBestLyricCandidateWithGemini } from './geminiClient';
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
export const DEFAULT_BLOCK_WORD_LYRICS = false;

const DEFAULT_SOURCE_STORAGE_KEY = 'echovault_default_lyrics_source_v1';
const AUTO_FALLBACK_STORAGE_KEY = 'echovault_lyrics_auto_fallback_v1';
const PREFER_WORD_LYRICS_STORAGE_KEY = 'echovault_prefer_word_lyrics_v1';
const BLOCK_WORD_LYRICS_STORAGE_KEY = 'echovault_block_word_lyrics_v1';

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

export function getBlockWordLyrics(): boolean {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_BLOCK_WORD_LYRICS;
    const saved = localStorage.getItem(BLOCK_WORD_LYRICS_STORAGE_KEY);
    return saved === null ? DEFAULT_BLOCK_WORD_LYRICS : saved === 'true';
  } catch {
    return DEFAULT_BLOCK_WORD_LYRICS;
  }
}

export function saveBlockWordLyrics(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BLOCK_WORD_LYRICS_STORAGE_KEY, String(enabled));
      // Keep legacy key synchronized for any background helpers
      localStorage.setItem(PREFER_WORD_LYRICS_STORAGE_KEY, String(!enabled));
    }
  } catch {
    // Ignore storage errors
  }
}

export function getPreferWordLyrics(): boolean {
  return !getBlockWordLyrics();
}

export function savePreferWordLyrics(enabled: boolean): void {
  saveBlockWordLyrics(!enabled);
}

/**
 * Downgrades a word-synced LyricRecord to line-synced without mutating the input record.
 * Used both when saving lyrics with "Block word lyrics" enabled and when rendering
 * already-stored word-synced lyrics while the toggle is active.
 */
export function stripWordSyncFromLyric(lyric: LyricRecord): LyricRecord {
  const hasWordData =
    lyric.syncMode === 'word' ||
    lyric.lines.some(
      (line) =>
        (line.words && line.words.length > 0) ||
        (line.backgroundWords && line.backgroundWords.length > 0)
    );
  if (!hasWordData) return lyric;

  return {
    ...lyric,
    syncMode: lyric.syncMode === 'word' ? 'line' : lyric.syncMode,
    lines: lyric.lines.map((line) => {
      const { words: _w, backgroundWords: _bw, ...rest } = line;
      return rest;
    }),
  };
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
  rateLimited?: boolean;
  retryAfterMs?: number;
  rateLimitedSources?: LyricsSourceId[];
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
  rateLimited?: boolean;
  retryAfterMs?: number;
  rateLimitedSources?: LyricsSourceId[];
  error?: string;
}

export interface LyricsCandidate {
  id: string;
  sourceId: LyricsSourceId;
  sourceName: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  syncMode: 'word' | 'line' | 'plain';
  hasWordSync: boolean;
  hasLineSync: boolean;
  wordSyncedLyrics: string | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  previewLines: string[];
  instrumental?: boolean;
}

export interface LyricsCandidatesResponse {
  candidates: LyricsCandidate[];
  triedSources: LyricsSourceId[];
  sourceCounts: Record<LyricsSourceId, number>;
  query: {
    title: string;
    artist: string;
    duration?: number;
  };
  usedFallback?: boolean;
  fromCache?: boolean;
  cachedAt?: number;
  rateLimited?: boolean;
  rateLimitedSources?: LyricsSourceId[];
}

const CANDIDATES_CACHE_INDEX_KEY = 'lyric_candidates_index_v1';
const CANDIDATES_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const CANDIDATES_CACHE_MAX_ENTRIES = 60;

interface CachedCandidatesEntry {
  response: LyricsCandidatesResponse;
  cachedAt: number;
}

interface CandidatesCacheIndexItem {
  key: string;
  updatedAt: number;
}

function buildCandidatesCacheKey(title: string, artist: string): string {
  const normTitle = title.toLowerCase().replace(/\s+/g, ' ').trim();
  const normArtist = artist.toLowerCase().replace(/\s+/g, ' ').trim();
  return `lyric_candidates_v1::${normTitle}::${normArtist}`;
}

async function readCachedCandidates(
  key: string,
  allowStaleOffline = false
): Promise<CachedCandidatesEntry | null> {
  try {
    const entry = await getCachedMetaJson<CachedCandidatesEntry>(key);
    if (!entry || !entry.response || !Array.isArray(entry.response.candidates)) return null;
    if (entry.response.candidates.length === 0) return null;
    const isFresh = Date.now() - (entry.cachedAt || 0) <= CANDIDATES_CACHE_TTL_MS;
    if (isFresh || allowStaleOffline) return entry;
    return null;
  } catch {
    return null;
  }
}

async function writeCachedCandidates(
  key: string,
  response: LyricsCandidatesResponse
): Promise<void> {
  if (!response.candidates || response.candidates.length === 0) return;
  try {
    const now = Date.now();
    const stored: CachedCandidatesEntry = {
      response: {
        ...response,
        fromCache: undefined,
        cachedAt: now,
      },
      cachedAt: now,
    };
    await setCachedMetaJson(key, stored);

    const prevIndex =
      (await getCachedMetaJson<CandidatesCacheIndexItem[]>(CANDIDATES_CACHE_INDEX_KEY)) ?? [];
    const nextIndex = [
      { key, updatedAt: now },
      ...prevIndex.filter((item) => item && item.key && item.key !== key),
    ];

    if (nextIndex.length > CANDIDATES_CACHE_MAX_ENTRIES) {
      const evicted = nextIndex.splice(CANDIDATES_CACHE_MAX_ENTRIES);
      for (const old of evicted) {
        await deleteMetaFlag(old.key).catch(() => {});
      }
    }
    await setCachedMetaJson(CANDIDATES_CACHE_INDEX_KEY, nextIndex);
  } catch {
    // Ignore IndexedDB quota/private mode errors gracefully
  }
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

type ClientCorsProvider = 'lrclib' | 'lyricsovh';

interface ClientProviderState {
  active: number;
  nextAllowedAt: number;
  cooldownUntil: number;
  failureStreak: number;
  waiters: Array<() => void>;
}

const CLIENT_PROVIDER_POLICIES: Record<
  ClientCorsProvider,
  { maxConcurrent: number; minIntervalMs: number; baseCooldownMs: number; maxCooldownMs: number }
> = {
  lrclib: { maxConcurrent: 3, minIntervalMs: 220, baseCooldownMs: 12_000, maxCooldownMs: 90_000 },
  lyricsovh: { maxConcurrent: 2, minIntervalMs: 300, baseCooldownMs: 12_000, maxCooldownMs: 90_000 },
};

const clientProviderStates: Record<ClientCorsProvider, ClientProviderState> = {
  lrclib: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  lyricsovh: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
};

interface ClientCachedJson<T> {
  ok: boolean;
  status: number;
  data: T | null;
  rateLimited: boolean;
  retryAfterMs: number;
}

const clientJsonCache = new Map<string, { value: ClientCachedJson<unknown>; expiresAt: number }>();
const clientInFlightMap = new Map<string, Promise<ClientCachedJson<unknown>>>();

function parseClientRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return 0;
  const trimmed = headerVal.trim();
  const sec = Number(trimmed);
  if (Number.isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
  const dt = Date.parse(trimmed);
  return Number.isFinite(dt) ? Math.max(0, dt - Date.now()) : 0;
}

function getClientCooldownRemainingMs(provider: ClientCorsProvider): number {
  return Math.max(0, clientProviderStates[provider].cooldownUntil - Date.now());
}

function triggerClientCooldown(provider: ClientCorsProvider, headerVal: string | null): number {
  const policy = CLIENT_PROVIDER_POLICIES[provider];
  const state = clientProviderStates[provider];
  state.failureStreak = Math.min(state.failureStreak + 1, 5);
  const backoff = Math.min(policy.maxCooldownMs, policy.baseCooldownMs * 2 ** (state.failureStreak - 1));
  const wait = Math.min(policy.maxCooldownMs, Math.max(parseClientRetryAfterMs(headerVal), backoff));
  const target = Date.now() + wait;
  if (target > state.cooldownUntil) state.cooldownUntil = target;
  return Math.max(0, state.cooldownUntil - Date.now());
}

async function fetchClientJsonCached<T>(
  provider: ClientCorsProvider,
  url: string,
  timeoutMs = 6500
): Promise<ClientCachedJson<T>> {
  const key = `${provider}:${url}`;
  const cached = clientJsonCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as ClientCachedJson<T>;
  }

  const cd = getClientCooldownRemainingMs(provider);
  if (cd > 0) {
    return { ok: false, status: 429, data: null, rateLimited: true, retryAfterMs: cd };
  }

  const existing = clientInFlightMap.get(key);
  if (existing) {
    return (await existing) as ClientCachedJson<T>;
  }

  const promise = (async (): Promise<ClientCachedJson<unknown>> => {
    const policy = CLIENT_PROVIDER_POLICIES[provider];
    const state = clientProviderStates[provider];

    if (state.active >= policy.maxConcurrent) {
      await new Promise<void>((resolve) => {
        state.waiters.push(resolve);
      });
    }
    state.active++;

    try {
      const midCd = getClientCooldownRemainingMs(provider);
      if (midCd > 0) {
        return { ok: false, status: 429, data: null, rateLimited: true, retryAfterMs: midCd };
      }

      const now = Date.now();
      const scheduledAt = Math.max(now, state.nextAllowedAt);
      state.nextAllowedAt = scheduledAt + policy.minIntervalMs;
      if (scheduledAt > now) {
        await new Promise<void>((r) => setTimeout(r, scheduledAt - now));
      }

      const postCd = getClientCooldownRemainingMs(provider);
      if (postCd > 0) {
        return { ok: false, status: 429, data: null, rateLimited: true, retryAfterMs: postCd };
      }

      const res = await fetchWithClientTimeout(url, { headers: { Accept: 'application/json' } }, timeoutMs);
      if (res.status === 429 || res.status === 503) {
        const retryAfterMs = triggerClientCooldown(provider, res.headers.get('retry-after'));
        return { ok: false, status: res.status, data: null, rateLimited: true, retryAfterMs };
      }
      if (!res.ok) {
        const miss: ClientCachedJson<unknown> = {
          ok: false,
          status: res.status,
          data: null,
          rateLimited: false,
          retryAfterMs: 0,
        };
        if (res.status === 404) {
          clientJsonCache.set(key, { value: miss, expiresAt: Date.now() + 2 * 60_000 });
        }
        return miss;
      }

      state.failureStreak = 0;
      const data = (await res.json()) as unknown;
      const hit: ClientCachedJson<unknown> = {
        ok: true,
        status: res.status,
        data,
        rateLimited: false,
        retryAfterMs: 0,
      };
      if (clientJsonCache.size >= 250) {
        const oldest = clientJsonCache.keys().next().value;
        if (oldest !== undefined) clientJsonCache.delete(oldest);
      }
      clientJsonCache.set(key, { value: hit, expiresAt: Date.now() + 10 * 60_000 });
      return hit;
    } catch {
      return { ok: false, status: 0, data: null, rateLimited: false, retryAfterMs: 0 };
    } finally {
      state.active = Math.max(0, state.active - 1);
      const next = state.waiters.shift();
      if (next) next();
      clientInFlightMap.delete(key);
    }
  })();

  clientInFlightMap.set(key, promise);
  return (await promise) as ClientCachedJson<T>;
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
  const rateLimitedSources = new Set<LyricsSourceId>();
  let maxRetryAfterMs = 0;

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
        if (getClientCooldownRemainingMs('lrclib') > 0) {
          rateLimitedSources.add('lrclib');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, getClientCooldownRemainingMs('lrclib'));
          return null;
        }
        const params = new URLSearchParams({ track_name: t, artist_name: a });
        if (includeDur && dur) params.set('duration', String(dur));
        const r = await fetchClientJsonCached<LrcClientRecord>(
          'lrclib',
          `https://lrclib.net/api/get?${params.toString()}`,
          6500
        );
        if (r.rateLimited) {
          rateLimitedSources.add('lrclib');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, r.retryAfterMs);
          return null;
        }
        if (r.ok && r.data && (r.data.syncedLyrics || r.data.plainLyrics || r.data.instrumental)) {
          return r.data;
        }
        return null;
      };

      const trySearch = async (params: Record<string, string>) => {
        if (getClientCooldownRemainingMs('lrclib') > 0) {
          rateLimitedSources.add('lrclib');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, getClientCooldownRemainingMs('lrclib'));
          return null;
        }
        const r = await fetchClientJsonCached<LrcClientRecord[]>(
          'lrclib',
          `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
          6500
        );
        if (r.rateLimited) {
          rateLimitedSources.add('lrclib');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, r.retryAfterMs);
          return null;
        }
        if (!r.ok || !Array.isArray(r.data)) return null;
        const usable = r.data.filter((x) => x?.syncedLyrics || x?.plainLyrics);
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
      };

      if (artist && getClientCooldownRemainingMs('lrclib') === 0) {
        match = (await tryGet(title, artist, true)) || (await tryGet(title, artist, false));
      }
      if (
        preferWordLyrics &&
        match &&
        !hasClientEnhancedLrcWordTags(match.syncedLyrics) &&
        artist &&
        getClientCooldownRemainingMs('lrclib') === 0
      ) {
        const wordHit = await trySearch({ track_name: title, artist_name: artist });
        if (
          wordHit &&
          hasClientEnhancedLrcWordTags(wordHit.syncedLyrics) &&
          (!dur || !wordHit.duration || Math.abs(wordHit.duration - dur) <= 10)
        ) {
          match = wordHit;
        }
      }
      if (!match && artist && getClientCooldownRemainingMs('lrclib') === 0) {
        match = await trySearch({ track_name: title, artist_name: artist });
      }
      if (
        !match &&
        primaryArtist &&
        (simpleTitle !== title || primaryArtist !== artist) &&
        getClientCooldownRemainingMs('lrclib') === 0
      ) {
        match =
          (await trySearch({ track_name: simpleTitle, artist_name: primaryArtist })) ||
          (await tryGet(simpleTitle, primaryArtist, false));
      }
      if (
        (!match || (preferWordLyrics && !hasClientEnhancedLrcWordTags(match.syncedLyrics))) &&
        getClientCooldownRemainingMs('lrclib') === 0
      ) {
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
        if (getClientCooldownRemainingMs('lyricsovh') > 0) {
          rateLimitedSources.add('lyricsovh');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, getClientCooldownRemainingMs('lyricsovh'));
          break;
        }
        const r = await fetchClientJsonCached<{ lyrics?: string }>(
          'lyricsovh',
          `https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`,
          6500
        );
        if (r.rateLimited) {
          rateLimitedSources.add('lyricsovh');
          maxRetryAfterMs = Math.max(maxRetryAfterMs, r.retryAfterMs);
          break;
        }
        if (r.ok && r.data) {
          const text = (r.data.lyrics || '')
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
    ...(rateLimitedSources.size > 0
      ? {
          rateLimited: true,
          retryAfterMs: maxRetryAfterMs || 12_000,
          rateLimitedSources: Array.from(rateLimitedSources),
        }
      : {}),
  };
}

function detectLyricExt(raw: string): 'ttml' | 'yrc' | 'lrc' {
  const trimmed = raw.trim();
  if (/^<(?:\?xml|tt\b)/i.test(trimmed)) return 'ttml';
  if (/^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(trimmed)) return 'yrc';
  return 'lrc';
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function parseTtmlTimeMs(val: string): number | null {
  const parts = val.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  if (parts.length === 2) return Math.round((parts[0] * 60 + parts[1]) * 1000);
  if (parts.length === 1) return Math.round(parts[0] * 1000);
  return null;
}

function parseRawLyricText(
  raw: string,
  baseName: string,
  trackId: string,
  targetDur: number
): LyricRecord {
  const ext = detectLyricExt(raw);
  if (ext === 'ttml' && typeof DOMParser === 'undefined') {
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
        const txt = decodeXmlEntities(sm[2]);
        if (sb !== null && txt) {
          const wd = Math.max(40, se !== null ? se - sb : 180);
          words.push(`(${sb},${wd},0)${txt} `);
        }
      }
      const plain = decodeXmlEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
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
      return parseLyricsFile(yrcRows.join('\n'), `${baseName}.yrc`, trackId, targetDur);
    }
    if (lrcRows.length >= 3) {
      return parseLyricsFile(lrcRows.join('\n'), `${baseName}.lrc`, trackId, targetDur);
    }
  }
  return parseLyricsFile(raw, `${baseName}.${ext}`, trackId, targetDur);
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
  const blockWordLyrics = !preferWordLyrics;

  // Compare all available lyric versions with Gemini.
  if (!sourceOnly && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const candidateRes = await fetchLyricsCandidatesForTrack(track);
      if (candidateRes.candidates.length > 0) {
        const picked = await pickBestLyricCandidateWithGemini(track, candidateRes.candidates, {
          blockWordLyrics,
        });
        if (picked) {
          const lyric = await candidateToLyricRecord(picked.candidate, track, preferWordLyrics);
          if (lyric.lines.length > 0) {
            return {
              found: true,
              lyric,
              source: picked.candidate.sourceName || getLyricsSourceLabel(picked.candidate.sourceId),
              sourceId: picked.candidate.sourceId,
              triedSources: candidateRes.triedSources,
              instrumental: false,
              recognized: {
                title: picked.candidate.title,
                artist: picked.candidate.artist,
                album: picked.candidate.album,
                duration: picked.candidate.duration,
              },
            };
          }
        }
      }
    } catch {
      // Fall through cleanly to single-endpoint lookup
    }
  }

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
    } else if (data.rateLimited || directRescue.rateLimited) {
      const mergedSources = Array.from(
        new Set([...(data.rateLimitedSources ?? []), ...(directRescue.rateLimitedSources ?? [])])
      );
      data = {
        ...data,
        rateLimited: true,
        retryAfterMs: Math.max(data.retryAfterMs ?? 0, directRescue.retryAfterMs ?? 0) || 12_000,
        rateLimitedSources: mergedSources,
      };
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

  if (preferWordLyrics && rawWord) {
    lyric = parseRawLyricText(rawWord, baseName, track.id, targetDur);
  } else if (rawSynced) {
    lyric = parseRawLyricText(rawSynced, baseName, track.id, targetDur);
  } else if (rawWord) {
    lyric = parseRawLyricText(rawWord, baseName, track.id, targetDur);
  } else if (rawPlain) {
    lyric = parseLyricsFile(rawPlain, `${baseName}.txt`, track.id, targetDur);
  }

  if (lyric) {
    const normalized = blockWordLyrics ? stripWordSyncFromLyric(lyric) : lyric;
    lyric = {
      ...normalized,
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
    ...(data.rateLimited
      ? {
          rateLimited: true,
          retryAfterMs: data.retryAfterMs,
          rateLimitedSources: data.rateLimitedSources,
        }
      : {}),
  };
}

function stripLrcTagsClient(lrc: string): string {
  return lrc
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
    )
    .filter((line) => line.length > 0)
    .join('\n');
}

function buildClientPreviewLines(
  plainLyrics: string | null,
  syncedLyrics: string | null
): string[] {
  const sourceText =
    plainLyrics?.trim() || (syncedLyrics ? stripLrcTagsClient(syncedLyrics) : '');
  if (!sourceText) return [];
  return sourceText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 4);
}

async function fetchDirectCorsCandidatesFallback(
  title: string,
  artist: string,
  dur?: number
): Promise<LyricsCandidatesResponse> {
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const primaryArtist = getPrimaryArtist(artist) || artist;
  const candidates: LyricsCandidate[] = [];
  const sourceCounts: Record<LyricsSourceId, number> = {
    lrclib: 0,
    netease: 0,
    kugou: 0,
    lyricsovh: 0,
  };

  // LRCLIB direct CORS search (up to 6 distinct versions)
  type LrcItem = {
    id?: number;
    trackName?: string;
    artistName?: string;
    albumName?: string;
    duration?: number;
    instrumental?: boolean;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
  };
  const paramSets: Array<Record<string, string>> = [];
  if (title && artist) {
    paramSets.push({ track_name: title, artist_name: artist });
  }
  const combinedQ = [primaryArtist || artist, simpleTitle || title]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (combinedQ) {
    paramSets.push({ q: combinedQ });
  }

  const seenLrcIds = new Set<number>();
  const lrcCollected: LrcItem[] = [];
  const lrcSettled = await Promise.allSettled(
    paramSets.map(async (params) => {
      const r = await fetchClientJsonCached<LrcItem[]>(
        'lrclib',
        `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
        7000
      );
      if (!r.ok || !Array.isArray(r.data)) return [] as LrcItem[];
      return r.data;
    })
  );
  for (const res of lrcSettled) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      if (!item || typeof item.id !== 'number' || seenLrcIds.has(item.id)) continue;
      if (!item.syncedLyrics && !item.plainLyrics) continue;
      seenLrcIds.add(item.id);
      lrcCollected.push(item);
    }
  }
  lrcCollected.sort((a, b) => {
    const aRank = hasClientEnhancedLrcWordTags(a.syncedLyrics) ? 0 : a.syncedLyrics ? 1 : 2;
    const bRank = hasClientEnhancedLrcWordTags(b.syncedLyrics) ? 0 : b.syncedLyrics ? 1 : 2;
    if (aRank !== bRank) return aRank - bRank;
    if (dur) {
      const da = a.duration ? Math.abs(a.duration - dur) : 999;
      const db = b.duration ? Math.abs(b.duration - dur) : 999;
      return da - db;
    }
    return 0;
  });

  const lrcItems: LyricsCandidate[] = lrcCollected.slice(0, 6).map((rec) => {
    const hasWord = hasClientEnhancedLrcWordTags(rec.syncedLyrics);
    const hasLine = Boolean(rec.syncedLyrics && /\[\d{1,2}:\d{2}/.test(rec.syncedLyrics));
    const plain = rec.plainLyrics || (rec.syncedLyrics ? stripLrcTagsClient(rec.syncedLyrics) : null);
    return {
      id: `lrclib_${rec.id}`,
      sourceId: 'lrclib',
      sourceName: 'LRCLIB',
      title: rec.trackName || title,
      artist: rec.artistName || artist || 'Unknown Artist',
      album: rec.albumName || undefined,
      duration: rec.duration ? Math.round(rec.duration) : undefined,
      syncMode: hasWord ? 'word' : hasLine ? 'line' : 'plain',
      hasWordSync: hasWord,
      hasLineSync: hasLine,
      wordSyncedLyrics: hasWord ? rec.syncedLyrics ?? null : null,
      syncedLyrics: rec.syncedLyrics ?? null,
      plainLyrics: plain || null,
      previewLines: buildClientPreviewLines(plain, rec.syncedLyrics ?? null),
      instrumental: Boolean(rec.instrumental),
    };
  });
  candidates.push(...lrcItems);
  sourceCounts.lrclib = lrcItems.length;

  // Lyrics.ovh direct CORS fallback
  if (artist && !/^unknown(\s+artist)?$/i.test(artist)) {
    const pairs: Array<[string, string]> = [[artist, title]];
    if (primaryArtist !== artist || simpleTitle !== title) {
      pairs.push([primaryArtist, simpleTitle]);
    }
    for (const [a, t] of pairs) {
      if (!a || !t) continue;
      if (getClientCooldownRemainingMs('lyricsovh') > 0) break;
      const r = await fetchClientJsonCached<{ lyrics?: string }>(
        'lyricsovh',
        `https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`,
        6500
      );
      if (r.rateLimited) break;
      if (r.ok && r.data) {
        const text = (r.data.lyrics || '')
          .replace(/\r\n/g, '\n')
          .replace(/^Paroles de la chanson .+?\n+/i, '')
          .trim();
        if (text.split('\n').filter((l) => l.trim().length > 0).length >= 3) {
          candidates.push({
            id: `lyricsovh_${a.toLowerCase().replace(/\W+/g, '').slice(0, 14)}_${t
              .toLowerCase()
              .replace(/\W+/g, '')
              .slice(0, 14)}`,
            sourceId: 'lyricsovh',
            sourceName: 'Lyrics.ovh',
            title,
            artist,
            duration: dur,
            syncMode: 'plain',
            hasWordSync: false,
            hasLineSync: false,
            wordSyncedLyrics: null,
            syncedLyrics: null,
            plainLyrics: text,
            previewLines: buildClientPreviewLines(text, null),
          });
          sourceCounts.lyricsovh = 1;
          break;
        }
      }
    }
  }

  return {
    candidates,
    triedSources: ['lrclib', 'lyricsovh'],
    sourceCounts,
    query: { title, artist, duration: dur },
    usedFallback: true,
  };
}

export async function fetchLyricsCandidatesForTrack(
  track: TrackRecord,
  options?: { customTitle?: string; customArtist?: string; forceRefresh?: boolean }
): Promise<LyricsCandidatesResponse> {
  const defaultMeta = extractCleanTitleArtist(track);
  const queryTitle = (options?.customTitle ?? defaultMeta.title).trim();
  const queryArtist = (options?.customArtist ?? defaultMeta.artist).trim();
  const dur = track.duration > 0 ? Math.round(track.duration) : undefined;

  if (!queryTitle) {
    return {
      candidates: [],
      triedSources: ['lrclib', 'netease', 'kugou', 'lyricsovh'],
      sourceCounts: { lrclib: 0, netease: 0, kugou: 0, lyricsovh: 0 },
      query: { title: '', artist: queryArtist, duration: dur },
    };
  }

  const cacheKey = buildCandidatesCacheKey(queryTitle, queryArtist);
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  if (!options?.forceRefresh) {
    const cached = await readCachedCandidates(cacheKey, isOffline);
    if (cached) {
      return {
        ...cached.response,
        fromCache: true,
        cachedAt: cached.cachedAt,
      };
    }
  }

  if (isOffline) {
    const stale = await readCachedCandidates(cacheKey, true);
    if (stale) {
      return {
        ...stale.response,
        fromCache: true,
        cachedAt: stale.cachedAt,
      };
    }
    return {
      candidates: [],
      triedSources: [],
      sourceCounts: { lrclib: 0, netease: 0, kugou: 0, lyricsovh: 0 },
      query: { title: queryTitle, artist: queryArtist, duration: dur },
    };
  }

  let serverData: LyricsCandidatesResponse | null = null;
  let needFallback = false;

  try {
    const res = await fetchWithClientTimeout(
      '/api/lyrics/candidates',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: queryTitle,
          artist: queryArtist,
          album: track.album,
          duration: dur,
          fileName: track.fileName,
        }),
      },
      24_000
    );
    const contentType = res.headers.get('content-type') || '';
    if (
      res.status === 404 ||
      res.status === 405 ||
      res.status >= 500 ||
      !contentType.includes('application/json')
    ) {
      needFallback = true;
    } else {
      const json = (await res.json().catch(() => null)) as LyricsCandidatesResponse | null;
      if (json && Array.isArray(json.candidates) && res.ok) {
        serverData = json;
      } else {
        needFallback = true;
      }
    }
  } catch {
    needFallback = true;
  }

  let finalResponse: LyricsCandidatesResponse;
  if (needFallback || !serverData) {
    finalResponse = await fetchDirectCorsCandidatesFallback(queryTitle, queryArtist, dur);
  } else if (serverData.candidates.length === 0) {
    // Merge direct browser CORS results if the server came back empty
    const corsRescue = await fetchDirectCorsCandidatesFallback(queryTitle, queryArtist, dur);
    finalResponse =
      corsRescue.candidates.length > 0
        ? {
            ...corsRescue,
            triedSources: serverData.triedSources,
            rateLimited: serverData.rateLimited,
            rateLimitedSources: serverData.rateLimitedSources,
          }
        : serverData;
  } else {
    finalResponse = serverData;
  }

  if (finalResponse.candidates.length > 0) {
    await writeCachedCandidates(cacheKey, finalResponse);
  } else {
    // Fall back to cached copy if network returned nothing
    const cached = await readCachedCandidates(cacheKey, true);
    if (cached) {
      return {
        ...cached.response,
        fromCache: true,
        cachedAt: cached.cachedAt,
      };
    }
  }

  return finalResponse;
}

export function getCandidateRawContent(
  candidate: LyricsCandidate,
  preferWordLyrics = true
): { content: string; ext: 'yrc' | 'lrc' | 'txt' | 'ttml' } {
  const rawWord = candidate.wordSyncedLyrics?.trim() || '';
  const rawSynced = candidate.syncedLyrics?.trim() || '';
  const rawPlain = candidate.plainLyrics?.trim() || '';

  if (preferWordLyrics && rawWord) {
    return { content: rawWord, ext: detectLyricExt(rawWord) };
  }
  if (rawSynced) {
    return { content: rawSynced, ext: detectLyricExt(rawSynced) };
  }
  if (rawWord) {
    return { content: rawWord, ext: detectLyricExt(rawWord) };
  }
  return { content: rawPlain, ext: 'txt' };
}

export async function candidateToLyricRecord(
  candidate: LyricsCandidate,
  track: TrackRecord,
  preferWordLyrics = true
): Promise<LyricRecord> {
  const baseName =
    (candidate.title || track.title || 'lyrics').replace(/[^\w\s-]/g, '').trim() || 'lyrics';
  const targetDur = track.duration || candidate.duration || 180;
  const { content, ext } = getCandidateRawContent(candidate, preferWordLyrics);

  const parsed =
    ext === 'txt'
      ? parseLyricsFile(content, `${baseName}.txt`, track.id, targetDur)
      : parseRawLyricText(content, baseName, track.id, targetDur);

  const normalized = preferWordLyrics ? parsed : stripWordSyncFromLyric(parsed);
  const enriched: LyricRecord = {
    ...normalized,
    source: candidate.sourceName,
    sourceId: candidate.sourceId,
  };
  return enrichLyricRomanization(enriched);
}

function sanitizeFileSegment(raw: string, fallback: string, maxLen = 42): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function buildCandidateFilename(
  candidate: LyricsCandidate,
  ext: string,
  index?: number
): string {
  const prefix = typeof index === 'number' ? `${String(index + 1).padStart(2, '0')}_` : '';
  const src = sanitizeFileSegment(candidate.sourceId, 'source', 14);
  const title = sanitizeFileSegment(candidate.title, 'lyrics', 36);
  const mode = candidate.syncMode;
  return `${prefix}${src}_${title}_${mode}.${ext}`;
}

export function downloadCandidateFile(candidate: LyricsCandidate, track: TrackRecord): string {
  const { content, ext } = getCandidateRawContent(candidate, true);
  const safeContent = content || '';
  const filename = buildCandidateFilename(
    { ...candidate, title: candidate.title || track.title },
    ext
  );
  const blob = new Blob([safeContent], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function downloadAllCandidatesZip(
  candidates: LyricsCandidate[],
  track: TrackRecord
): Promise<{ filename: string; count: number }> {
  const zip = new JSZip();
  const usedNames = new Set<string>();
  const manifestEntries: Array<{
    file: string;
    source: string;
    sourceId: LyricsSourceId;
    title: string;
    artist: string;
    album?: string;
    duration?: number;
    syncMode: string;
  }> = [];

  candidates.forEach((candidate, idx) => {
    const { content, ext } = getCandidateRawContent(candidate, true);
    if (!content) return;
    let filename = buildCandidateFilename(
      { ...candidate, title: candidate.title || track.title },
      ext,
      idx
    );
    let dedupe = 2;
    while (usedNames.has(filename.toLowerCase())) {
      const dot = filename.lastIndexOf('.');
      const stem = dot >= 0 ? filename.slice(0, dot) : filename;
      filename = `${stem}_${dedupe}.${ext}`;
      dedupe++;
    }
    usedNames.add(filename.toLowerCase());
    zip.file(filename, content);
    manifestEntries.push({
      file: filename,
      source: candidate.sourceName,
      sourceId: candidate.sourceId,
      title: candidate.title,
      artist: candidate.artist,
      album: candidate.album,
      duration: candidate.duration,
      syncMode: candidate.syncMode,
    });
  });

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        track: {
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
        },
        downloadedAt: new Date().toISOString(),
        totalVersions: manifestEntries.length,
        versions: manifestEntries,
      },
      null,
      2
    )
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${sanitizeFileSegment(track.artist, 'artist', 24)}_-_${sanitizeFileSegment(
    track.title,
    'song',
    36
  )}_lyrics_versions.zip`;
  triggerBlobDownload(blob, zipName);
  return { filename: zipName, count: manifestEntries.length };
}
