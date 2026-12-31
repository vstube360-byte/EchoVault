import zlib from 'node:zlib';
import { spotdlFetchLyrics } from './spotdlBridge.js';

const LRCLIB_HEADERS = {
  'User-Agent': 'EchoVault/1.0 (https://github.com/vstube360-byte/EchoVault)',
  Accept: 'application/json',
};

const NETEASE_HEADERS = {
  Referer: 'https://music.163.com/',
  Origin: 'https://music.163.com',
  'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

const KUGOU_HEADERS = {
  Referer: 'https://www.kugou.com/',
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
};

export interface LrcLibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export interface RecognizedTrackInfo {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  artworkUrl?: string;
}

export type ServerLyricsSourceId = 'lrclib' | 'netease' | 'kugou' | 'lyricsovh';

const ORDERED_LYRICS_SOURCES: readonly ServerLyricsSourceId[] = [
  'lrclib',
  'netease',
  'kugou',
  'lyricsovh',
];

const SOURCE_LABELS: Record<ServerLyricsSourceId, string> = {
  lrclib: 'LRCLIB',
  netease: 'NetEase',
  kugou: 'Kugou',
  lyricsovh: 'Lyrics.ovh',
};

function parseValidSourceId(raw: unknown): ServerLyricsSourceId | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase() as ServerLyricsSourceId;
  return ORDERED_LYRICS_SOURCES.includes(normalized) ? normalized : null;
}

function cleanQueryText(raw: string): string {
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

function extractTitleAndArtist(
  rawTitle: string,
  rawArtist: string,
  rawFileName: string
): { title: string; artist: string } {
  let title = cleanQueryText(rawTitle || rawFileName || '');
  let artist = (rawArtist || '').trim();
  const isUnknownArtist = !artist || /^unknown(\s+artist)?$/i.test(artist);

  if (isUnknownArtist) {
    artist = '';
    const candidate = cleanQueryText(rawTitle || rawFileName || '');
    const parts = candidate.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      artist = parts[0].trim();
      title = parts.slice(1).join(' - ').trim();
    }
  } else {
    artist = cleanQueryText(artist);
  }

  return { title, artist };
}

type ProviderKey = ServerLyricsSourceId | 'itunes' | 'deezer';

interface ProviderPolicy {
  maxConcurrent: number;
  minIntervalMs: number;
  baseCooldownMs: number;
  maxCooldownMs: number;
  cooldownOn403: boolean;
}

const PROVIDER_POLICIES: Record<ProviderKey, ProviderPolicy> = {
  lrclib: {
    maxConcurrent: 3,
    minIntervalMs: 180,
    baseCooldownMs: 15_000,
    maxCooldownMs: 120_000,
    cooldownOn403: true,
  },
  netease: {
    maxConcurrent: 2,
    minIntervalMs: 320,
    baseCooldownMs: 20_000,
    maxCooldownMs: 120_000,
    cooldownOn403: true,
  },
  kugou: {
    maxConcurrent: 2,
    minIntervalMs: 320,
    baseCooldownMs: 20_000,
    maxCooldownMs: 120_000,
    cooldownOn403: true,
  },
  lyricsovh: {
    maxConcurrent: 2,
    minIntervalMs: 250,
    baseCooldownMs: 15_000,
    maxCooldownMs: 90_000,
    cooldownOn403: true,
  },
  itunes: {
    maxConcurrent: 1,
    minIntervalMs: 550,
    baseCooldownMs: 30_000,
    maxCooldownMs: 120_000,
    cooldownOn403: true,
  },
  deezer: {
    maxConcurrent: 2,
    minIntervalMs: 350,
    baseCooldownMs: 20_000,
    maxCooldownMs: 90_000,
    cooldownOn403: true,
  },
};

interface ProviderState {
  active: number;
  nextAllowedAt: number;
  cooldownUntil: number;
  failureStreak: number;
  waiters: Array<() => void>;
}

const providerStates: Record<ProviderKey, ProviderState> = {
  lrclib: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  netease: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  kugou: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  lyricsovh: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  itunes: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
  deezer: { active: 0, nextAllowedAt: 0, cooldownUntil: 0, failureStreak: 0, waiters: [] },
};

interface CachedJsonResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
  rateLimited: boolean;
  retryAfterMs: number;
}

const CACHE_MAX_ENTRIES = 500;
const CACHE_HIT_TTL_MS = 10 * 60_000;
const CACHE_MISS_TTL_MS = 2 * 60_000;

const jsonResponseCache = new Map<string, { value: CachedJsonResult<unknown>; expiresAt: number }>();
const inFlightJsonMap = new Map<string, Promise<CachedJsonResult<unknown>>>();

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return 0;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return 0;
}

function getProviderCooldownRemainingMs(provider: ProviderKey): number {
  return Math.max(0, providerStates[provider].cooldownUntil - Date.now());
}

function triggerProviderCooldown(provider: ProviderKey, retryAfterHeader: string | null): number {
  const policy = PROVIDER_POLICIES[provider];
  const state = providerStates[provider];
  state.failureStreak = Math.min(state.failureStreak + 1, 6);
  const backoff = Math.min(policy.maxCooldownMs, policy.baseCooldownMs * 2 ** (state.failureStreak - 1));
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  const cooldownMs = Math.min(policy.maxCooldownMs, Math.max(retryAfterMs, backoff));
  const target = Date.now() + cooldownMs;
  if (target > state.cooldownUntil) {
    state.cooldownUntil = target;
  }
  return Math.max(0, state.cooldownUntil - Date.now());
}

function acquireProviderSlot(provider: ProviderKey): Promise<void> {
  const policy = PROVIDER_POLICIES[provider];
  const state = providerStates[provider];
  if (state.active < policy.maxConcurrent) {
    state.active++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    state.waiters.push(() => {
      state.active++;
      resolve();
    });
  });
}

function releaseProviderSlot(provider: ProviderKey): void {
  const state = providerStates[provider];
  state.active = Math.max(0, state.active - 1);
  const next = state.waiters.shift();
  if (next) next();
}

function reserveProviderSpacing(provider: ProviderKey): Promise<void> {
  const policy = PROVIDER_POLICIES[provider];
  const state = providerStates[provider];
  const now = Date.now();
  const scheduledAt = Math.max(now, state.nextAllowedAt);
  state.nextAllowedAt = scheduledAt + policy.minIntervalMs;
  const waitMs = scheduledAt - now;
  if (waitMs <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => setTimeout(resolve, waitMs));
}

function setCachedJson(key: string, value: CachedJsonResult<unknown>, ttlMs: number): void {
  if (jsonResponseCache.has(key)) {
    jsonResponseCache.delete(key);
  }
  jsonResponseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (jsonResponseCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = jsonResponseCache.keys().next().value;
    if (oldestKey !== undefined) {
      jsonResponseCache.delete(oldestKey);
    }
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 5500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface RateLimitTracker {
  rateLimitedSources: Set<ServerLyricsSourceId>;
  maxRetryAfterMs: number;
}

function recordRateLimit(
  tracker: RateLimitTracker | undefined,
  provider: ProviderKey,
  retryAfterMs: number
): void {
  if (!tracker) return;
  if (
    provider === 'lrclib' ||
    provider === 'netease' ||
    provider === 'kugou' ||
    provider === 'lyricsovh'
  ) {
    tracker.rateLimitedSources.add(provider);
  }
  if (retryAfterMs > tracker.maxRetryAfterMs) {
    tracker.maxRetryAfterMs = retryAfterMs;
  }
}

async function fetchJsonCached<T>(
  provider: ProviderKey,
  url: string,
  options: RequestInit = {},
  timeoutMs = 5500,
  tracker?: RateLimitTracker
): Promise<CachedJsonResult<T>> {
  const cacheKey = `${provider}:${url}`;
  const cached = jsonResponseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const val = cached.value as CachedJsonResult<T>;
    if (val.rateLimited) {
      recordRateLimit(tracker, provider, val.retryAfterMs);
    }
    return val;
  }

  const cooldownMs = getProviderCooldownRemainingMs(provider);
  if (cooldownMs > 0) {
    recordRateLimit(tracker, provider, cooldownMs);
    return {
      ok: false,
      status: 429,
      data: null,
      rateLimited: true,
      retryAfterMs: cooldownMs,
    };
  }

  const existing = inFlightJsonMap.get(cacheKey);
  if (existing) {
    const shared = (await existing) as CachedJsonResult<T>;
    if (shared.rateLimited) {
      recordRateLimit(tracker, provider, shared.retryAfterMs);
    }
    return shared;
  }

  const promise = (async (): Promise<CachedJsonResult<unknown>> => {
    await acquireProviderSlot(provider);
    try {
      const midCooldown = getProviderCooldownRemainingMs(provider);
      if (midCooldown > 0) {
        return {
          ok: false,
          status: 429,
          data: null,
          rateLimited: true,
          retryAfterMs: midCooldown,
        };
      }

      await reserveProviderSpacing(provider);
      const afterWaitCooldown = getProviderCooldownRemainingMs(provider);
      if (afterWaitCooldown > 0) {
        return {
          ok: false,
          status: 429,
          data: null,
          rateLimited: true,
          retryAfterMs: afterWaitCooldown,
        };
      }

      const res = await fetchWithTimeout(url, options, timeoutMs);
      const policy = PROVIDER_POLICIES[provider];
      if (
        res.status === 429 ||
        res.status === 503 ||
        (policy.cooldownOn403 && res.status === 403)
      ) {
        const retryAfterMs = triggerProviderCooldown(provider, res.headers.get('retry-after'));
        return {
          ok: false,
          status: res.status,
          data: null,
          rateLimited: true,
          retryAfterMs,
        };
      }

      if (!res.ok) {
        const missRes: CachedJsonResult<unknown> = {
          ok: false,
          status: res.status,
          data: null,
          rateLimited: false,
          retryAfterMs: 0,
        };
        if (res.status === 404) {
          setCachedJson(cacheKey, missRes, CACHE_MISS_TTL_MS);
        }
        return missRes;
      }

      providerStates[provider].failureStreak = 0;
      const data = (await res.json()) as unknown;
      const hitRes: CachedJsonResult<unknown> = {
        ok: true,
        status: res.status,
        data,
        rateLimited: false,
        retryAfterMs: 0,
      };
      setCachedJson(cacheKey, hitRes, CACHE_HIT_TTL_MS);
      return hitRes;
    } catch {
      return {
        ok: false,
        status: 0,
        data: null,
        rateLimited: false,
        retryAfterMs: 0,
      };
    } finally {
      releaseProviderSlot(provider);
      inFlightJsonMap.delete(cacheKey);
    }
  })();

  inFlightJsonMap.set(cacheKey, promise);
  const outcome = (await promise) as CachedJsonResult<T>;
  if (outcome.rateLimited) {
    recordRateLimit(tracker, provider, outcome.retryAfterMs);
  }
  return outcome;
}

function normTokens(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titlesLookRelated(a: string, b: string): boolean {
  const na = normTokens(a);
  const nb = normTokens(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;

  // Compact comparison handles CJK/Korean/Japanese titles without spaces
  const ca = na.replace(/\s+/g, '');
  const cb = nb.replace(/\s+/g, '');
  if (ca.length >= 2 && cb.length >= 2 && (ca.includes(cb) || cb.includes(ca))) {
    return true;
  }

  const wordsA = new Set(na.split(' ').filter((w) => w.length > 1));
  const wordsB = nb.split(' ').filter((w) => w.length > 1);
  if (wordsA.size === 0 || wordsB.length === 0) return false;
  const overlap = wordsB.filter((w) => wordsA.has(w)).length;
  return overlap / Math.min(wordsA.size, wordsB.length) >= 0.55;
}

function hasValidLrcLines(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  if (/纯音乐[，,\s]*请欣赏/.test(lrc)) return false;
  const timedLines = lrc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(l) &&
        l.replace(/\[[^\]]+\]/g, '').trim().length > 0
    );
  return timedLines.length >= 3;
}

function hasEnhancedLrcWordTags(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  const matches = lrc.match(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g);
  return Boolean(matches && matches.length >= 3);
}

function hasValidYrcLines(yrc: string | null | undefined): boolean {
  if (!yrc) return false;
  if (/纯音乐[，,\s]*请欣赏/.test(yrc)) return false;
  const timedLines = yrc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\[\d+,\d+\]\(\d+,\d+,\d+\)/.test(l));
  return timedLines.length >= 3;
}

function stripLrcTimestamps(lrc: string): string {
  return lrc
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\[[^\]]+\]/g, '')
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
    )
    .filter((line) => line.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(line))
    .join('\n');
}

function stripYrcTimestamps(yrc: string): string {
  return yrc
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('{')) return '';
      return trimmed
        .replace(/^\[\d+,\d+\]/, '')
        .replace(/\(\d+,\d+,\d+\)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter((line) => line.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(line))
    .join('\n');
}

export async function recognizeViaItunes(
  title: string,
  artist: string,
  duration?: number
): Promise<RecognizedTrackInfo | null> {
  const term = [artist, title].filter(Boolean).join(' ').trim();
  if (!term) return null;

  const url = `https://itunes.apple.com/search?${new URLSearchParams({
    term,
    media: 'music',
    entity: 'song',
    limit: '5',
  }).toString()}`;
  const res = await fetchJsonCached<{
    results?: Array<{
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      trackTimeMillis?: number;
      artworkUrl100?: string;
    }>;
  }>('itunes', url, {}, 4500);
  if (!res.ok || !res.data) return null;
  const results = res.data.results || [];
    if (results.length === 0) return null;

    let best = results[0];
    if (duration && duration > 0) {
      let bestScore = Infinity;
      for (const item of results) {
        const itemDur = (item.trackTimeMillis || 0) / 1000;
        const diff = itemDur > 0 ? Math.abs(itemDur - duration) : 999;
        if (diff < bestScore) {
          bestScore = diff;
          best = item;
        }
      }
    }

    if (!best.trackName || !best.artistName) return null;
    return {
      title: best.trackName,
      artist: best.artistName,
      album: best.collectionName,
      duration: best.trackTimeMillis ? Math.round(best.trackTimeMillis / 1000) : undefined,
      artworkUrl: best.artworkUrl100
        ? best.artworkUrl100.replace(/100x100bb/i, '300x300bb')
        : undefined,
    };
}

export async function recognizeViaDeezer(
  title: string,
  artist: string,
  duration?: number
): Promise<RecognizedTrackInfo | null> {
  const term = [artist, title].filter(Boolean).join(' ').trim();
  if (!term) return null;

  const res = await fetchJsonCached<{
    data?: Array<{
      title?: string;
      duration?: number;
      artist?: { name?: string };
      album?: { title?: string; cover_medium?: string };
    }>;
  }>(
    'deezer',
    `https://api.lyrics.ovh/suggest/${encodeURIComponent(term)}`,
    {},
    4500
  );
  if (!res.ok || !res.data) return null;
  const list = res.data.data || [];
  if (list.length === 0) return null;

  let best = list[0];
  if (duration && duration > 0) {
    let bestDiff = Infinity;
    for (const item of list.slice(0, 5)) {
      const diff = item.duration ? Math.abs(item.duration - duration) : 999;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item;
      }
    }
  }

  if (!best.title || !best.artist?.name) return null;
  return {
    title: best.title,
    artist: best.artist.name,
    album: best.album?.title,
    duration: best.duration,
    artworkUrl: best.album?.cover_medium?.replace(/^http:\/\//i, 'https://'),
  };
}

const ALLOWED_ARTWORK_HOSTS = [
  'mzstatic.com',
  'dzcdn.net',
  'deezer.com',
  'is1-ssl.mzstatic.com',
  'is2-ssl.mzstatic.com',
  'is3-ssl.mzstatic.com',
  'is4-ssl.mzstatic.com',
  'is5-ssl.mzstatic.com',
];

function isAllowedArtworkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_ARTWORK_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  } catch {
    return false;
  }
}

export async function inlineArtworkAsDataUrl(url: string | undefined): Promise<string | undefined> {
  if (!url || !isAllowedArtworkUrl(url)) return undefined;
  try {
    const res = await fetchWithTimeout(url, { redirect: 'follow' }, 3500);
    if (res.url && !isAllowedArtworkUrl(res.url)) return undefined;
    if (!res.ok) return url;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return url;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 250 * 1024) return url;
    return `data:${contentType};base64,${buf.toString('base64')}`;
  } catch {
    return url;
  }
}

async function queryLrcLibGet(
  params: Record<string, string>,
  tracker?: RateLimitTracker
): Promise<LrcLibRecord | null> {
  const res = await fetchJsonCached<LrcLibRecord>(
    'lrclib',
    `https://lrclib.net/api/get?${new URLSearchParams(params).toString()}`,
    { headers: LRCLIB_HEADERS },
    5500,
    tracker
  );
  if (!res.ok || !res.data) return null;
  const rec = res.data;
  if (rec && (rec.syncedLyrics || rec.plainLyrics || rec.instrumental)) {
    return rec;
  }
  return null;
}

async function queryLrcLibSearch(
  params: Record<string, string>,
  duration?: number,
  tracker?: RateLimitTracker
): Promise<LrcLibRecord | null> {
  const res = await fetchJsonCached<LrcLibRecord[]>(
    'lrclib',
    `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
    { headers: LRCLIB_HEADERS },
    5500,
    tracker
  );
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;

  const usable = res.data.filter((r) => Boolean(r.syncedLyrics || r.plainLyrics));
  if (usable.length === 0) return null;

  usable.sort((a, b) => {
    const aWord = hasEnhancedLrcWordTags(a.syncedLyrics) ? 0 : 1;
    const bWord = hasEnhancedLrcWordTags(b.syncedLyrics) ? 0 : 1;
    if (aWord !== bWord) return aWord - bWord;
    const aSynced = a.syncedLyrics ? 0 : 1;
    const bSynced = b.syncedLyrics ? 0 : 1;
    if (aSynced !== bSynced) return aSynced - bSynced;
    if (duration && duration > 0) {
      const aDiff = a.duration ? Math.abs(a.duration - duration) : 999;
      const bDiff = b.duration ? Math.abs(b.duration - duration) : 999;
      return aDiff - bDiff;
    }
    return 0;
  });

  return usable[0];
}

interface NetEaseSongItem {
  id?: number;
  name?: string;
  dt?: number;
  duration?: number;
  ar?: Array<{ name?: string }>;
  artists?: Array<{ name?: string }>;
}

async function searchNetEaseSongs(
  query: string,
  tracker?: RateLimitTracker
): Promise<NetEaseSongItem[]> {
  const endpoints = [
    `https://music.163.com/api/cloudsearch/pc?${new URLSearchParams({
      s: query,
      type: '1',
      limit: '6',
    }).toString()}`,
    `https://music.163.com/api/search/get?${new URLSearchParams({
      s: query,
      type: '1',
      limit: '6',
    }).toString()}`,
  ];

  for (const url of endpoints) {
    const res = await fetchJsonCached<{ result?: { songs?: NetEaseSongItem[] } }>(
      'netease',
      url,
      { headers: NETEASE_HEADERS },
      5000,
      tracker
    );
    if (res.rateLimited) break;
    if (!res.ok || !res.data) continue;
    const songs = res.data.result?.songs || [];
    if (songs.length > 0) return songs;
  }
  return [];
}

async function fetchNetEaseLyricById(
  songId: number,
  tracker?: RateLimitTracker
): Promise<{
  syncedLyrics: string | null;
  wordSyncedLyrics: string | null;
  plainLyrics: string;
} | null> {
  const endpoints = [
    `https://interface.music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`,
    `https://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`,
  ];

  for (const url of endpoints) {
    const res = await fetchJsonCached<{
      lrc?: { lyric?: string };
      yrc?: { lyric?: string };
    }>('netease', url, { headers: NETEASE_HEADERS }, 5000, tracker);
    if (res.rateLimited) break;
    if (!res.ok || !res.data) continue;
    const rawLrc = res.data.lrc?.lyric || '';
    const rawYrc = res.data.yrc?.lyric || '';
    const validLrc = hasValidLrcLines(rawLrc) ? rawLrc : null;
    const validYrc = hasValidYrcLines(rawYrc) ? rawYrc : null;
    if (validYrc || validLrc) {
      return {
        syncedLyrics: validLrc,
        wordSyncedLyrics: validYrc,
        plainLyrics: validYrc
          ? stripYrcTimestamps(validYrc)
          : stripLrcTimestamps(validLrc || ''),
      };
    }
  }
  return null;
}

async function queryNetEaseLyrics(
  title: string,
  artist: string,
  duration?: number,
  options?: { preferWordLyrics?: boolean },
  tracker?: RateLimitTracker
): Promise<{
  syncedLyrics: string | null;
  wordSyncedLyrics: string | null;
  plainLyrics: string;
} | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const maxCandidates = options?.preferWordLyrics === false ? 2 : 4;

  const queries = Array.from(
    new Set(
      [
        [title, artist].filter(Boolean).join(' ').trim(),
        [simpleTitle, primaryArtist].filter(Boolean).join(' ').trim(),
      ].filter(Boolean)
    )
  );

  let lineFallback: {
    syncedLyrics: string | null;
    wordSyncedLyrics: string | null;
    plainLyrics: string;
  } | null = null;

  for (const query of queries) {
    if (getProviderCooldownRemainingMs('netease') > 0) break;
    const rawSongs = await searchNetEaseSongs(query, tracker);
    if (rawSongs.length === 0) continue;

    const songs = rawSongs.filter(
      (s) =>
        s.id &&
        s.name &&
        (titlesLookRelated(s.name, title) || titlesLookRelated(s.name, simpleTitle))
    );
    const pool = songs.length > 0 ? songs : rawSongs.slice(0, 2);

    if (duration && duration > 0) {
      pool.sort((a, b) => {
        const aMs = a.dt ?? a.duration ?? 0;
        const bMs = b.dt ?? b.duration ?? 0;
        const da = aMs > 0 ? Math.abs(aMs / 1000 - duration) : 999;
        const db = bMs > 0 ? Math.abs(bMs / 1000 - duration) : 999;
        return da - db;
      });
    }

    for (const song of pool.slice(0, maxCandidates)) {
      if (!song.id) continue;
      if (getProviderCooldownRemainingMs('netease') > 0) break;
      const fetched = await fetchNetEaseLyricById(song.id, tracker);
      if (fetched) {
        if (fetched.wordSyncedLyrics) {
          return fetched;
        }
        if (!lineFallback) {
          lineFallback = fetched;
        }
      }
    }

    if (lineFallback && options?.preferWordLyrics === false) {
      return lineFallback;
    }
  }

  return lineFallback;
}

interface KugouCandidate {
  id?: string;
  accesskey?: string;
  song?: string;
  singer?: string;
  duration?: number;
}

async function searchKugouCandidates(
  keyword: string,
  duration?: number,
  tracker?: RateLimitTracker
): Promise<KugouCandidate[]> {
  const params = new URLSearchParams({
    ver: '1',
    man: 'yes',
    client: 'mobi',
    keyword,
  });
  if (duration && duration > 0) {
    params.set('duration', String(Math.round(duration * 1000)));
  }

  const endpoints = [
    `https://krcs.kugou.com/search?${params.toString()}`,
    `https://lyrics.kugou.com/search?${params.toString()}`,
  ];

  for (const url of endpoints) {
    const res = await fetchJsonCached<{ candidates?: KugouCandidate[] }>(
      'kugou',
      url,
      { headers: KUGOU_HEADERS },
      5000,
      tracker
    );
    if (res.rateLimited) break;
    if (!res.ok || !res.data) continue;
    if (Array.isArray(res.data.candidates) && res.data.candidates.length > 0) {
      return res.data.candidates;
    }
  }
  return [];
}

const KRC_KEY = Buffer.from([
  0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
  0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
]);

function decodeKrcToYrc(krcBase64: string): { yrc: string; plain: string } | null {
  try {
    const raw = Buffer.from(krcBase64, 'base64');
    if (raw.length < 16) return null;
    if (raw[0] !== 0x6b || raw[1] !== 0x72 || raw[2] !== 0x63 || raw[3] !== 0x31) {
      return null;
    }
    const encrypted = raw.subarray(4);
    const xored = Buffer.allocUnsafe(encrypted.length);
    for (let i = 0; i < encrypted.length; i++) {
      xored[i] = encrypted[i] ^ KRC_KEY[i % 16];
    }
    const inflated = zlib.inflateSync(xored).toString('utf8');
    const yrcLines: string[] = [];
    const plainLines: string[] = [];
    const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;

    for (const rawLine of inflated.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      const lm = trimmed.match(/^\[(\d+),(\d+)\](.*)$/);
      if (!lm) continue;
      const lineStart = parseInt(lm[1], 10);
      const lineDur = parseInt(lm[2], 10);
      const body = lm[3] || '';
      if (!body.trim()) continue;

      const words: string[] = [];
      let plainLine = '';
      wordRe.lastIndex = 0;
      let wm: RegExpExecArray | null;
      while ((wm = wordRe.exec(body)) !== null) {
        const offsetMs = parseInt(wm[1], 10);
        const wDur = Math.max(20, parseInt(wm[2], 10));
        const txt = wm[3];
        if (!txt) continue;
        words.push(`(${lineStart + offsetMs},${wDur},0)${txt}`);
        plainLine += txt;
      }

      const cleanPlain = plainLine.replace(/\s+/g, ' ').trim();
      if (words.length > 0 && cleanPlain && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(cleanPlain)) {
        yrcLines.push(`[${lineStart},${Math.max(100, lineDur)}]${words.join('')}`);
        plainLines.push(cleanPlain);
      }
    }

    if (yrcLines.length < 3) return null;
    return { yrc: yrcLines.join('\n'), plain: plainLines.join('\n') };
  } catch {
    return null;
  }
}

async function queryKugouWordLyrics(
  title: string,
  artist: string,
  duration?: number,
  tracker?: RateLimitTracker
): Promise<{ wordSyncedLyrics: string; plainLyrics: string } | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const keywords = Array.from(
    new Set(
      [
        [artist, title].filter(Boolean).join(' - ').trim(),
        [primaryArtist, simpleTitle].filter(Boolean).join(' - ').trim(),
        simpleTitle,
      ].filter(Boolean)
    )
  );

  for (const keyword of keywords) {
    if (getProviderCooldownRemainingMs('kugou') > 0) break;
    const rawCandidates = await searchKugouCandidates(keyword, duration, tracker);
    if (rawCandidates.length === 0) continue;

    const candidates = rawCandidates.filter(
      (c) =>
        c.id &&
        c.accesskey &&
        (!c.song || titlesLookRelated(c.song, title) || titlesLookRelated(c.song, simpleTitle))
    );
    if (candidates.length === 0) continue;

    if (duration && duration > 0) {
      candidates.sort((a, b) => {
        const da = a.duration ? Math.abs(a.duration / 1000 - duration) : 999;
        const db = b.duration ? Math.abs(b.duration / 1000 - duration) : 999;
        return da - db;
      });
    }

    for (const cand of candidates.slice(0, 3)) {
      if (getProviderCooldownRemainingMs('kugou') > 0) break;
      const dlRes = await fetchJsonCached<{ content?: string }>(
        'kugou',
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
          cand.id!
        )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=krc&charset=utf8`,
        { headers: KUGOU_HEADERS },
        5000,
        tracker
      );
      if (dlRes.rateLimited) break;
      if (!dlRes.ok || !dlRes.data?.content) continue;
      const decoded = decodeKrcToYrc(dlRes.data.content);
      if (decoded) {
        return {
          wordSyncedLyrics: decoded.yrc,
          plainLyrics: decoded.plain,
        };
      }
    }
  }

  return null;
}

async function queryKugouLyrics(
  title: string,
  artist: string,
  duration?: number,
  tracker?: RateLimitTracker
): Promise<{ syncedLyrics: string; plainLyrics: string } | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const keywords = Array.from(
    new Set(
      [
        [artist, title].filter(Boolean).join(' - ').trim(),
        [primaryArtist, simpleTitle].filter(Boolean).join(' - ').trim(),
        simpleTitle,
      ].filter(Boolean)
    )
  );

  for (const keyword of keywords) {
    if (getProviderCooldownRemainingMs('kugou') > 0) break;
    const rawCandidates = await searchKugouCandidates(keyword, duration, tracker);
    if (rawCandidates.length === 0) continue;

    const candidates = rawCandidates.filter(
      (c) =>
        c.id &&
        c.accesskey &&
        (!c.song || titlesLookRelated(c.song, title) || titlesLookRelated(c.song, simpleTitle))
    );
    if (candidates.length === 0) continue;

    for (const cand of candidates.slice(0, 2)) {
      if (getProviderCooldownRemainingMs('kugou') > 0) break;
      const dlRes = await fetchJsonCached<{ content?: string }>(
        'kugou',
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
          cand.id!
        )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=lrc&charset=utf8`,
        { headers: KUGOU_HEADERS },
        5000,
        tracker
      );
      if (dlRes.rateLimited) break;
      if (!dlRes.ok || !dlRes.data?.content) continue;
      const decoded = Buffer.from(dlRes.data.content, 'base64').toString('utf8');
      if (hasValidLrcLines(decoded)) {
        return {
          syncedLyrics: decoded,
          plainLyrics: stripLrcTimestamps(decoded),
        };
      }
    }
  }

  return null;
}

function cleanLyricsOvhText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/^Paroles de la chanson .+?\n+/i, '')
    .trim();
}

async function queryLyricsOvh(
  title: string,
  artist: string,
  tracker?: RateLimitTracker
): Promise<string | null> {
  if (!title || !artist || /^unknown(\s+artist)?$/i.test(artist)) return null;

  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;

  const pairs: Array<[string, string]> = [[artist, title]];
  if (primaryArtist !== artist || simpleTitle !== title) {
    pairs.push([primaryArtist, simpleTitle]);
  }

  for (const [a, t] of pairs) {
    if (!a || !t) continue;
    if (getProviderCooldownRemainingMs('lyricsovh') > 0) break;
    const res = await fetchJsonCached<{ lyrics?: string }>(
      'lyricsovh',
      `https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`,
      { headers: { Accept: 'application/json' } },
      5500,
      tracker
    );
    if (res.rateLimited) break;
    if (!res.ok || !res.data) continue;
    const text = cleanLyricsOvhText(res.data.lyrics || '');
    if (text.split('\n').filter((l) => l.trim().length > 0).length >= 3) {
      return text;
    }
  }

  return null;
}

interface SourceLookupResult {
  sourceId: ServerLyricsSourceId;
  sourceName: string;
  wordSyncedLyrics: string | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  instrumental: boolean;
  lrcMatch?: LrcLibRecord | null;
}

function isReasonableLrcMatch(
  candidate: LrcLibRecord,
  refTitle: string,
  refDuration?: number
): boolean {
  if (candidate.trackName && refTitle && !titlesLookRelated(candidate.trackName, refTitle)) {
    return false;
  }
  if (refDuration && refDuration > 0 && candidate.duration && candidate.duration > 0) {
    if (Math.abs(candidate.duration - refDuration) > 10) return false;
  }
  return true;
}

async function runLrcLibLookup(ctx: {
  parsedTitle: string;
  parsedArtist: string;
  queryTitle: string;
  queryArtist: string;
  cleanAlbum: string;
  trackDur?: number;
  preferWordLyrics: boolean;
  canonicalMatch: RecognizedTrackInfo | null;
  tracker?: RateLimitTracker;
}): Promise<{ result: SourceLookupResult; canonicalMatch: RecognizedTrackInfo | null }> {
  let { queryTitle, queryArtist, canonicalMatch } = ctx;
  const { tracker } = ctx;
  let lrcMatch: LrcLibRecord | null = null;

  const simpleTitle = stripFeaturedAndParens(queryTitle) || queryTitle;
  const primaryArtist = getPrimaryArtist(queryArtist) || queryArtist;

  if (queryTitle && queryArtist && getProviderCooldownRemainingMs('lrclib') === 0) {
    const exactParams: Record<string, string> = {
      track_name: queryTitle,
      artist_name: queryArtist,
    };
    if (ctx.cleanAlbum || canonicalMatch?.album) {
      exactParams.album_name = ctx.cleanAlbum || canonicalMatch?.album || '';
    }
    if (ctx.trackDur) exactParams.duration = String(ctx.trackDur);
    lrcMatch = await queryLrcLibGet(exactParams, tracker);

    if (!lrcMatch && getProviderCooldownRemainingMs('lrclib') === 0) {
      lrcMatch = await queryLrcLibGet({
        track_name: queryTitle,
        artist_name: queryArtist,
      }, tracker);
    }
  }

  // Upgrade to enhanced word-synced LRC when the exact /get hit only has line/plain lyrics
  if (
    ctx.preferWordLyrics &&
    lrcMatch &&
    !hasEnhancedLrcWordTags(lrcMatch.syncedLyrics) &&
    queryTitle &&
    queryArtist &&
    getProviderCooldownRemainingMs('lrclib') === 0
  ) {
    const wordCandidate = await queryLrcLibSearch(
      { track_name: queryTitle, artist_name: queryArtist },
      ctx.trackDur,
      tracker
    );
    if (
      wordCandidate &&
      hasEnhancedLrcWordTags(wordCandidate.syncedLyrics) &&
      isReasonableLrcMatch(wordCandidate, queryTitle, ctx.trackDur)
    ) {
      lrcMatch = wordCandidate;
    }
  }

  if (!lrcMatch && queryTitle && queryArtist && getProviderCooldownRemainingMs('lrclib') === 0) {
    lrcMatch = await queryLrcLibSearch(
      { track_name: queryTitle, artist_name: queryArtist },
      ctx.trackDur,
      tracker
    );
  }

  if (
    !lrcMatch &&
    (simpleTitle !== queryTitle || primaryArtist !== queryArtist) &&
    simpleTitle &&
    primaryArtist &&
    getProviderCooldownRemainingMs('lrclib') === 0
  ) {
    lrcMatch =
      (await queryLrcLibSearch(
        { track_name: simpleTitle, artist_name: primaryArtist },
        ctx.trackDur,
        tracker
      )) ||
      (await queryLrcLibGet(
        {
          track_name: simpleTitle,
          artist_name: primaryArtist,
        },
        tracker
      ));
  }

  if (!lrcMatch && !canonicalMatch) {
    canonicalMatch =
      (await recognizeViaItunes(ctx.parsedTitle, ctx.parsedArtist, ctx.trackDur)) ||
      (await recognizeViaDeezer(ctx.parsedTitle, ctx.parsedArtist, ctx.trackDur));
    if (canonicalMatch && getProviderCooldownRemainingMs('lrclib') === 0) {
      queryTitle = canonicalMatch.title || queryTitle;
      queryArtist = canonicalMatch.artist || queryArtist;
      lrcMatch =
        (await queryLrcLibSearch(
          { track_name: queryTitle, artist_name: queryArtist },
          ctx.trackDur,
          tracker
        )) ||
        (await queryLrcLibGet(
          {
            track_name: queryTitle,
            artist_name: queryArtist,
          },
          tracker
        ));
    }
  }

  if (
    (!lrcMatch || (ctx.preferWordLyrics && !hasEnhancedLrcWordTags(lrcMatch.syncedLyrics))) &&
    getProviderCooldownRemainingMs('lrclib') === 0
  ) {
    const q = [primaryArtist || ctx.parsedArtist, simpleTitle || ctx.parsedTitle]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (q) {
      const qCandidate = await queryLrcLibSearch({ q }, ctx.trackDur, tracker);
      if (qCandidate) {
        if (!lrcMatch) {
          lrcMatch = qCandidate;
        } else if (
          ctx.preferWordLyrics &&
          hasEnhancedLrcWordTags(qCandidate.syncedLyrics) &&
          isReasonableLrcMatch(qCandidate, queryTitle || ctx.parsedTitle, ctx.trackDur)
        ) {
          lrcMatch = qCandidate;
        }
      }
    }
  }

  const syncedLyrics = lrcMatch?.syncedLyrics || null;
  return {
    canonicalMatch,
    result: {
      sourceId: 'lrclib',
      sourceName: SOURCE_LABELS.lrclib,
      wordSyncedLyrics: hasEnhancedLrcWordTags(syncedLyrics) ? syncedLyrics : null,
      syncedLyrics,
      plainLyrics: lrcMatch?.plainLyrics || null,
      instrumental: Boolean(lrcMatch?.instrumental),
      lrcMatch,
    },
  };
}

export async function fetchOnlineLyricsPayload(input: {
  title?: unknown;
  artist?: unknown;
  album?: unknown;
  duration?: unknown;
  fileName?: unknown;
  preferredSource?: unknown;
  sourceOnly?: unknown;
  preferWordLyrics?: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const startedAt = Date.now();
  const MAX_BUDGET_MS = 24_000;

  const {
    title,
    artist,
    album,
    duration,
    fileName,
    preferredSource,
    sourceOnly,
    preferWordLyrics: rawPreferWord,
  } = input ?? {};
  const parsed = extractTitleAndArtist(
    typeof title === 'string' ? title.slice(0, 300) : '',
    typeof artist === 'string' ? artist.slice(0, 300) : '',
    typeof fileName === 'string' ? fileName.slice(0, 300) : ''
  );

  if (!parsed.title) {
    return {
      status: 400,
      body: { error: 'Track title or filename is required.' },
    };
  }

  const validPreferred = parseValidSourceId(preferredSource) ?? 'lrclib';
  const strictSingleSource = sourceOnly === true;
  const preferWordLyrics = rawPreferWord !== false;

  const sourcesToTry: ServerLyricsSourceId[] = strictSingleSource
    ? [validPreferred]
    : [validPreferred, ...ORDERED_LYRICS_SOURCES.filter((s) => s !== validPreferred)];

  const trackDur =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? Math.round(duration)
      : undefined;
  const cleanAlbum =
    typeof album === 'string' && album.trim() && !/^local\s*import$/i.test(album.trim())
      ? album.trim().slice(0, 300)
      : '';

  let canonicalMatch: RecognizedTrackInfo | null = null;
  if (!parsed.artist) {
    canonicalMatch =
      (await recognizeViaItunes(parsed.title, '', trackDur)) ||
      (await recognizeViaDeezer(parsed.title, '', trackDur));
  }

  let queryTitle = canonicalMatch?.title || parsed.title;
  let queryArtist = canonicalMatch?.artist || parsed.artist;

  const tracker: RateLimitTracker = {
    rateLimitedSources: new Set(),
    maxRetryAfterMs: 0,
  };

  const triedSources: ServerLyricsSourceId[] = [];
  const lookupState: {
    lrcMatch: LrcLibRecord | null;
    instrumental: boolean;
    bestWordSynced: SourceLookupResult | null;
    bestSynced: SourceLookupResult | null;
    bestPlain: SourceLookupResult | null;
  } = {
    lrcMatch: null,
    instrumental: false,
    bestWordSynced: null,
    bestSynced: null,
    bestPlain: null,
  };

  const applyLookupOutcome = (resObj: SourceLookupResult | null) => {
    if (!resObj) return;
    if (resObj.lrcMatch) lookupState.lrcMatch = resObj.lrcMatch;
    if (resObj.instrumental) lookupState.instrumental = true;
    if (resObj.wordSyncedLyrics && !lookupState.bestWordSynced) {
      lookupState.bestWordSynced = resObj;
    } else if (resObj.syncedLyrics && !lookupState.bestSynced) {
      lookupState.bestSynced = resObj;
    } else if (resObj.plainLyrics && !lookupState.bestPlain) {
      lookupState.bestPlain = resObj;
    }
  };

  const lookupSource = async (
    sourceId: ServerLyricsSourceId,
    skipPlainFallback: boolean
  ): Promise<SourceLookupResult | null> => {
    const cooldownMs = getProviderCooldownRemainingMs(sourceId);
    if (cooldownMs > 0) {
      recordRateLimit(tracker, sourceId, cooldownMs);
      return null;
    }
    triedSources.push(sourceId);

    if (sourceId === 'lrclib') {
      const outcome = await runLrcLibLookup({
        parsedTitle: parsed.title,
        parsedArtist: parsed.artist,
        queryTitle,
        queryArtist,
        cleanAlbum,
        trackDur,
        preferWordLyrics,
        canonicalMatch,
        tracker,
      });
      if (outcome.canonicalMatch) {
        canonicalMatch = outcome.canonicalMatch;
        queryTitle = canonicalMatch.title || queryTitle;
        queryArtist = canonicalMatch.artist || queryArtist;
      }
      return outcome.result;
    }

    if (sourceId === 'netease') {
      const netease = await queryNetEaseLyrics(
        queryTitle,
        queryArtist,
        trackDur,
        { preferWordLyrics },
        tracker
      );
      if (!netease) return null;
      return {
        sourceId: 'netease',
        sourceName: SOURCE_LABELS.netease,
        wordSyncedLyrics: netease.wordSyncedLyrics,
        syncedLyrics: netease.syncedLyrics,
        plainLyrics: netease.plainLyrics,
        instrumental: false,
      };
    }

    if (sourceId === 'kugou') {
      if (skipPlainFallback && preferWordLyrics && !strictSingleSource) {
        const kugouWordFast = await queryKugouWordLyrics(queryTitle, queryArtist, trackDur, tracker);
        if (!kugouWordFast?.wordSyncedLyrics) return null;
        return {
          sourceId: 'kugou',
          sourceName: SOURCE_LABELS.kugou,
          wordSyncedLyrics: kugouWordFast.wordSyncedLyrics,
          syncedLyrics: null,
          plainLyrics: kugouWordFast.plainLyrics,
          instrumental: false,
        };
      }
      if (preferWordLyrics) {
        const kugouWord = await queryKugouWordLyrics(queryTitle, queryArtist, trackDur, tracker);
        if (kugouWord?.wordSyncedLyrics) {
          return {
            sourceId: 'kugou',
            sourceName: SOURCE_LABELS.kugou,
            wordSyncedLyrics: kugouWord.wordSyncedLyrics,
            syncedLyrics: null,
            plainLyrics: kugouWord.plainLyrics,
            instrumental: false,
          };
        }
      }
      if (getProviderCooldownRemainingMs('kugou') > 0) return null;
      const kugou = await queryKugouLyrics(queryTitle, queryArtist, trackDur, tracker);
      if (!kugou) return null;
      const isWord = hasEnhancedLrcWordTags(kugou.syncedLyrics);
      return {
        sourceId: 'kugou',
        sourceName: SOURCE_LABELS.kugou,
        wordSyncedLyrics: isWord ? kugou.syncedLyrics : null,
        syncedLyrics: kugou.syncedLyrics,
        plainLyrics: kugou.plainLyrics,
        instrumental: false,
      };
    }

    if (sourceId === 'lyricsovh') {
      if (skipPlainFallback) return null;
      if (!queryArtist && !canonicalMatch) {
        canonicalMatch =
          (await recognizeViaItunes(parsed.title, parsed.artist, trackDur)) ||
          (await recognizeViaDeezer(parsed.title, parsed.artist, trackDur));
        if (canonicalMatch) {
          queryTitle = canonicalMatch.title || queryTitle;
          queryArtist = canonicalMatch.artist || queryArtist;
        }
      }
      if (!queryArtist) return null;
      const ovh = await queryLyricsOvh(queryTitle, queryArtist, tracker);
      if (!ovh) return null;
      return {
        sourceId: 'lyricsovh',
        sourceName: SOURCE_LABELS.lyricsovh,
        wordSyncedLyrics: null,
        syncedLyrics: null,
        plainLyrics: ovh,
        instrumental: false,
      };
    }

    return null;
  };

  // Phase 1: Try the preferred source first (if not currently in cooldown).
  const primarySource = sourcesToTry[0];
  const remainingSources = sourcesToTry.slice(1);
  if (primarySource && getProviderCooldownRemainingMs(primarySource) === 0) {
    applyLookupOutcome(await lookupSource(primarySource, false));
  } else if (primarySource) {
    recordRateLimit(tracker, primarySource, getProviderCooldownRemainingMs(primarySource));
  }

  const foundEnoughFromPrimary =
    Boolean(lookupState.bestWordSynced) ||
    strictSingleSource ||
    (!preferWordLyrics && Boolean(lookupState.bestSynced));

  // Phase 2: Query remaining non-cooled-down fallback sources simultaneously through the rate limiter.
  if (!foundEnoughFromPrimary && remainingSources.length > 0 && Date.now() - startedAt < MAX_BUDGET_MS) {
    const skipPlain = Boolean(lookupState.bestSynced);
    const eligible = remainingSources.filter((src) => {
      if (skipPlain && src === 'lyricsovh') return false;
      const cd = getProviderCooldownRemainingMs(src);
      if (cd > 0) {
        recordRateLimit(tracker, src, cd);
        return false;
      }
      return true;
    });
    if (eligible.length > 0) {
      const settled = await Promise.allSettled(
        eligible.map((src) => lookupSource(src, skipPlain))
      );
      for (const s of settled) {
        if (s.status === 'fulfilled') {
          applyLookupOutcome(s.value);
        }
      }
    }
  }

  const winning = lookupState.bestWordSynced || lookupState.bestSynced || lookupState.bestPlain;
  const offlineArtwork = await inlineArtworkAsDataUrl(canonicalMatch?.artworkUrl);

  const recognized: RecognizedTrackInfo = {
    title: canonicalMatch?.title || lookupState.lrcMatch?.trackName || parsed.title,
    artist:
      canonicalMatch?.artist ||
      lookupState.lrcMatch?.artistName ||
      parsed.artist ||
      'Unknown Artist',
    album: canonicalMatch?.album || lookupState.lrcMatch?.albumName || cleanAlbum || undefined,
    duration: canonicalMatch?.duration || lookupState.lrcMatch?.duration || trackDur,
    artworkUrl: offlineArtwork,
  };

  if (
    !winning ||
    (!winning.wordSyncedLyrics && !winning.syncedLyrics && !winning.plainLyrics)
  ) {
    // Fallback to local spotDL lyrics providers (syncedlyrics / MusixMatch / AZLyrics / Genius) when available.
    if (!strictSingleSource && !lookupState.instrumental) {
      const spotdlRes = await spotdlFetchLyrics(
        recognized.title || parsed.title,
        recognized.artist && recognized.artist !== 'Unknown Artist' ? recognized.artist : parsed.artist,
        recognized.album,
        recognized.duration
      );
      if (spotdlRes.found && spotdlRes.lyrics) {
        const isSynced = Boolean(spotdlRes.synced);
        const providerLabel = spotdlRes.source
          ? `spotDL (${spotdlRes.source})`
          : 'spotDL';
        return {
          status: 200,
          body: {
            found: true,
            source: providerLabel,
            sourceId: validPreferred,
            triedSources,
            syncMode: isSynced ? 'line' : 'plain',
            wordSyncedLyrics: null,
            syncedLyrics: isSynced ? spotdlRes.lyrics : null,
            plainLyrics: isSynced ? null : spotdlRes.lyrics,
            instrumental: false,
            recognized,
          },
        };
      }
    }

    const rateLimitedSources = Array.from(tracker.rateLimitedSources);
    return {
      status: 200,
      body: {
        found: false,
        source: (triedSources.length > 0 ? triedSources : sourcesToTry)
          .map((s) => SOURCE_LABELS[s])
          .join(' / '),
        sourceId: validPreferred,
        triedSources,
        instrumental: lookupState.instrumental,
        recognized,
        ...(rateLimitedSources.length > 0
          ? {
              rateLimited: true,
              retryAfterMs: tracker.maxRetryAfterMs || 15_000,
              rateLimitedSources,
            }
          : {}),
      },
    };
  }

  const syncMode = winning.wordSyncedLyrics
    ? 'word'
    : winning.syncedLyrics
      ? 'line'
      : 'plain';

  return {
    status: 200,
    body: {
      found: true,
      source: winning.sourceName,
      sourceId: winning.sourceId,
      triedSources,
      syncMode,
      wordSyncedLyrics: winning.wordSyncedLyrics,
      syncedLyrics: winning.syncedLyrics,
      plainLyrics: winning.plainLyrics,
      instrumental: lookupState.instrumental,
      recognized,
    },
  };
}

export interface LyricsCandidateItem {
  id: string;
  sourceId: ServerLyricsSourceId;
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

function buildPreviewLines(
  plainLyrics: string | null,
  syncedLyrics: string | null,
  wordSyncedLyrics: string | null
): string[] {
  const sourceText =
    plainLyrics?.trim() ||
    (syncedLyrics ? stripLrcTimestamps(syncedLyrics) : '') ||
    (wordSyncedLyrics ? stripYrcTimestamps(wordSyncedLyrics) : '');
  if (!sourceText) return [];
  return sourceText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(l))
    .slice(0, 4);
}

async function fetchLrcLibCandidateList(
  queryTitle: string,
  queryArtist: string,
  trackDur?: number
): Promise<LyricsCandidateItem[]> {
  const simpleTitle = stripFeaturedAndParens(queryTitle) || queryTitle;
  const primaryArtist = getPrimaryArtist(queryArtist) || queryArtist;
  const paramSets: Array<Record<string, string>> = [];

  if (queryTitle && queryArtist) {
    paramSets.push({ track_name: queryTitle, artist_name: queryArtist });
  }
  const combinedQ = [primaryArtist || queryArtist, simpleTitle || queryTitle]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (combinedQ) {
    paramSets.push({ q: combinedQ });
  }

  const seenIds = new Set<number>();
  const collected: LrcLibRecord[] = [];

  const responses = await Promise.allSettled(
    paramSets.map(async (params) => {
      const res = await fetchJsonCached<LrcLibRecord[]>(
        'lrclib',
        `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
        { headers: LRCLIB_HEADERS },
        6000
      );
      if (!res.ok || !Array.isArray(res.data)) return [] as LrcLibRecord[];
      return res.data;
    })
  );

  for (const r of responses) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      if (!item || typeof item.id !== 'number' || seenIds.has(item.id)) continue;
      if (!item.syncedLyrics && !item.plainLyrics) continue;
      seenIds.add(item.id);
      collected.push(item);
    }
  }

  collected.sort((a, b) => {
    const aRank = hasEnhancedLrcWordTags(a.syncedLyrics) ? 0 : a.syncedLyrics ? 1 : 2;
    const bRank = hasEnhancedLrcWordTags(b.syncedLyrics) ? 0 : b.syncedLyrics ? 1 : 2;
    if (aRank !== bRank) return aRank - bRank;
    if (trackDur && trackDur > 0) {
      const da = a.duration ? Math.abs(a.duration - trackDur) : 999;
      const db = b.duration ? Math.abs(b.duration - trackDur) : 999;
      return da - db;
    }
    return 0;
  });

  return collected.slice(0, 6).map((rec) => {
    const hasWord = hasEnhancedLrcWordTags(rec.syncedLyrics);
    const hasLine = Boolean(rec.syncedLyrics && hasValidLrcLines(rec.syncedLyrics));
    const plain = rec.plainLyrics || (rec.syncedLyrics ? stripLrcTimestamps(rec.syncedLyrics) : null);
    return {
      id: `lrclib_${rec.id}`,
      sourceId: 'lrclib',
      sourceName: SOURCE_LABELS.lrclib,
      title: rec.trackName || queryTitle,
      artist: rec.artistName || queryArtist || 'Unknown Artist',
      album: rec.albumName || undefined,
      duration: rec.duration ? Math.round(rec.duration) : undefined,
      syncMode: hasWord ? 'word' : hasLine ? 'line' : 'plain',
      hasWordSync: hasWord,
      hasLineSync: hasLine,
      wordSyncedLyrics: hasWord ? rec.syncedLyrics ?? null : null,
      syncedLyrics: rec.syncedLyrics ?? null,
      plainLyrics: plain || null,
      previewLines: buildPreviewLines(plain, rec.syncedLyrics ?? null, hasWord ? rec.syncedLyrics ?? null : null),
      instrumental: Boolean(rec.instrumental),
    };
  });
}

async function fetchNetEaseCandidateList(
  queryTitle: string,
  queryArtist: string,
  trackDur?: number
): Promise<LyricsCandidateItem[]> {
  const simpleTitle = stripFeaturedAndParens(queryTitle) || queryTitle;
  const primaryArtist = getPrimaryArtist(queryArtist) || queryArtist;
  const q = [queryTitle, queryArtist].filter(Boolean).join(' ').trim();
  const fallbackQ = [simpleTitle, primaryArtist].filter(Boolean).join(' ').trim();
  if (!q && !fallbackQ) return [];

  let songs = await searchNetEaseSongs(q || fallbackQ);
  if (songs.length === 0 && fallbackQ && fallbackQ !== q) {
    songs = await searchNetEaseSongs(fallbackQ);
  }
  if (songs.length === 0) return [];

  const seen = new Set<number>();
  const uniqueSongs = songs.filter((s): s is NetEaseSongItem & { id: number } => {
    if (!s.id || seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });

  if (trackDur && trackDur > 0) {
    uniqueSongs.sort((a, b) => {
      const aMs = a.dt ?? a.duration ?? 0;
      const bMs = b.dt ?? b.duration ?? 0;
      const da = aMs > 0 ? Math.abs(aMs / 1000 - trackDur) : 999;
      const db = bMs > 0 ? Math.abs(bMs / 1000 - trackDur) : 999;
      return da - db;
    });
  }

  const topSongs = uniqueSongs.slice(0, 5);
  const fetched = await Promise.allSettled(
    topSongs.map(async (song) => {
      const lyric = await fetchNetEaseLyricById(song.id);
      if (!lyric) return null;
      const artistsList = song.ar || song.artists || [];
      const artistName =
        artistsList
          .map((a) => a.name)
          .filter(Boolean)
          .join(', ') || queryArtist || 'Unknown Artist';
      const durMs = song.dt ?? song.duration;
      const hasWord = Boolean(lyric.wordSyncedLyrics);
      const hasLine = Boolean(lyric.syncedLyrics);
      const albumName = (song as { al?: { name?: string }; album?: { name?: string } }).al?.name ||
        (song as { al?: { name?: string }; album?: { name?: string } }).album?.name;
      const item: LyricsCandidateItem = {
        id: `netease_${song.id}`,
        sourceId: 'netease',
        sourceName: SOURCE_LABELS.netease,
        title: song.name || queryTitle,
        artist: artistName,
        album: albumName || undefined,
        duration: durMs && durMs > 0 ? Math.round(durMs / 1000) : undefined,
        syncMode: hasWord ? 'word' : hasLine ? 'line' : 'plain',
        hasWordSync: hasWord,
        hasLineSync: hasLine,
        wordSyncedLyrics: lyric.wordSyncedLyrics,
        syncedLyrics: lyric.syncedLyrics,
        plainLyrics: lyric.plainLyrics || null,
        previewLines: buildPreviewLines(
          lyric.plainLyrics || null,
          lyric.syncedLyrics,
          lyric.wordSyncedLyrics
        ),
      };
      return item;
    })
  );

  const items: LyricsCandidateItem[] = [];
  for (const r of fetched) {
    if (r.status === 'fulfilled' && r.value) items.push(r.value);
  }
  return items;
}

async function fetchKugouCandidateList(
  queryTitle: string,
  queryArtist: string,
  trackDur?: number
): Promise<LyricsCandidateItem[]> {
  const simpleTitle = stripFeaturedAndParens(queryTitle) || queryTitle;
  const primaryArtist = getPrimaryArtist(queryArtist) || queryArtist;
  const keyword = [queryArtist, queryTitle].filter(Boolean).join(' - ').trim() || simpleTitle;
  if (!keyword) return [];

  let candidates = await searchKugouCandidates(keyword, trackDur);
  if (candidates.length === 0 && (primaryArtist !== queryArtist || simpleTitle !== queryTitle)) {
    const alt = [primaryArtist, simpleTitle].filter(Boolean).join(' - ').trim() || simpleTitle;
    if (alt) candidates = await searchKugouCandidates(alt, trackDur);
  }
  if (candidates.length === 0) return [];

  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    if (!c.id || !c.accesskey || seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });

  if (trackDur && trackDur > 0) {
    unique.sort((a, b) => {
      const da = a.duration ? Math.abs(a.duration / 1000 - trackDur) : 999;
      const db = b.duration ? Math.abs(b.duration / 1000 - trackDur) : 999;
      return da - db;
    });
  }

  const top = unique.slice(0, 4);
  const fetched = await Promise.allSettled(
    top.map(async (cand) => {
      let wordYrc: string | null = null;
      let syncedLrc: string | null = null;
      let plain: string | null = null;

      const krcRes = await fetchJsonCached<{ content?: string }>(
        'kugou',
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
          cand.id!
        )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=krc&charset=utf8`,
        { headers: KUGOU_HEADERS },
        5000
      );
      if (krcRes.ok && krcRes.data?.content) {
        const decoded = decodeKrcToYrc(krcRes.data.content);
        if (decoded) {
          wordYrc = decoded.yrc;
          plain = decoded.plain;
        }
      }

      if (!wordYrc && getProviderCooldownRemainingMs('kugou') === 0) {
        const lrcRes = await fetchJsonCached<{ content?: string }>(
          'kugou',
          `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
            cand.id!
          )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=lrc&charset=utf8`,
          { headers: KUGOU_HEADERS },
          5000
        );
        if (lrcRes.ok && lrcRes.data?.content) {
          const decoded = Buffer.from(lrcRes.data.content, 'base64').toString('utf8');
          if (hasValidLrcLines(decoded)) {
            syncedLrc = decoded;
            plain = stripLrcTimestamps(decoded);
          }
        }
      }

      if (!wordYrc && !syncedLrc) return null;
      const isEnhancedLrc = hasEnhancedLrcWordTags(syncedLrc);
      const hasWord = Boolean(wordYrc) || isEnhancedLrc;
      const item: LyricsCandidateItem = {
        id: `kugou_${cand.id}`,
        sourceId: 'kugou',
        sourceName: SOURCE_LABELS.kugou,
        title: cand.song || queryTitle,
        artist: cand.singer || queryArtist || 'Unknown Artist',
        duration: cand.duration && cand.duration > 0 ? Math.round(cand.duration / 1000) : undefined,
        syncMode: hasWord ? 'word' : 'line',
        hasWordSync: hasWord,
        hasLineSync: Boolean(syncedLrc),
        wordSyncedLyrics: wordYrc || (isEnhancedLrc ? syncedLrc : null),
        syncedLyrics: syncedLrc,
        plainLyrics: plain,
        previewLines: buildPreviewLines(plain, syncedLrc, wordYrc),
      };
      return item;
    })
  );

  const items: LyricsCandidateItem[] = [];
  for (const r of fetched) {
    if (r.status === 'fulfilled' && r.value) items.push(r.value);
  }
  return items;
}

async function fetchLyricsOvhCandidateList(
  queryTitle: string,
  queryArtist: string,
  trackDur?: number
): Promise<LyricsCandidateItem[]> {
  if (!queryTitle || !queryArtist || /^unknown(\s+artist)?$/i.test(queryArtist)) return [];
  const text = await queryLyricsOvh(queryTitle, queryArtist);
  if (!text) return [];
  return [
    {
      id: `lyricsovh_${normTokens(queryArtist).slice(0, 16)}_${normTokens(queryTitle).slice(0, 16)}`,
      sourceId: 'lyricsovh',
      sourceName: SOURCE_LABELS.lyricsovh,
      title: queryTitle,
      artist: queryArtist,
      duration: trackDur,
      syncMode: 'plain',
      hasWordSync: false,
      hasLineSync: false,
      wordSyncedLyrics: null,
      syncedLyrics: null,
      plainLyrics: text,
      previewLines: buildPreviewLines(text, null, null),
    },
  ];
}

export async function fetchLyricsCandidatesPayload(input: {
  title?: unknown;
  artist?: unknown;
  album?: unknown;
  duration?: unknown;
  fileName?: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { title, artist, duration, fileName } = input ?? {};
  const parsed = extractTitleAndArtist(
    typeof title === 'string' ? title.slice(0, 300) : '',
    typeof artist === 'string' ? artist.slice(0, 300) : '',
    typeof fileName === 'string' ? fileName.slice(0, 300) : ''
  );

  if (!parsed.title) {
    return {
      status: 400,
      body: { error: 'Track title or filename is required.' },
    };
  }

  const trackDur =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? Math.round(duration)
      : undefined;

  let queryTitle = parsed.title;
  let queryArtist = parsed.artist;

  if (!queryArtist) {
    const rec =
      (await recognizeViaItunes(parsed.title, '', trackDur)) ||
      (await recognizeViaDeezer(parsed.title, '', trackDur));
    if (rec) {
      queryTitle = rec.title || queryTitle;
      queryArtist = rec.artist || queryArtist;
    }
  }

  const rateLimitedBefore = new Set<ServerLyricsSourceId>();
  for (const src of ORDERED_LYRICS_SOURCES) {
    if (getProviderCooldownRemainingMs(src) > 0) {
      rateLimitedBefore.add(src);
    }
  }

  const [lrclibRes, neteaseRes, kugouRes, ovhRes] = await Promise.allSettled([
    rateLimitedBefore.has('lrclib')
      ? Promise.resolve([] as LyricsCandidateItem[])
      : fetchLrcLibCandidateList(queryTitle, queryArtist, trackDur),
    rateLimitedBefore.has('netease')
      ? Promise.resolve([] as LyricsCandidateItem[])
      : fetchNetEaseCandidateList(queryTitle, queryArtist, trackDur),
    rateLimitedBefore.has('kugou')
      ? Promise.resolve([] as LyricsCandidateItem[])
      : fetchKugouCandidateList(queryTitle, queryArtist, trackDur),
    rateLimitedBefore.has('lyricsovh')
      ? Promise.resolve([] as LyricsCandidateItem[])
      : fetchLyricsOvhCandidateList(queryTitle, queryArtist, trackDur),
  ]);

  const rateLimitedSources = ORDERED_LYRICS_SOURCES.filter(
    (src) => rateLimitedBefore.has(src) || getProviderCooldownRemainingMs(src) > 0
  );

  const candidates: LyricsCandidateItem[] = [
    ...(lrclibRes.status === 'fulfilled' ? lrclibRes.value : []),
    ...(neteaseRes.status === 'fulfilled' ? neteaseRes.value : []),
    ...(kugouRes.status === 'fulfilled' ? kugouRes.value : []),
    ...(ovhRes.status === 'fulfilled' ? ovhRes.value : []),
  ];

  // Rank word-synced first, then line-synced, then plain; break ties by closest duration match
  const modeRank = (m: 'word' | 'line' | 'plain') => (m === 'word' ? 0 : m === 'line' ? 1 : 2);
  candidates.sort((a, b) => {
    const mr = modeRank(a.syncMode) - modeRank(b.syncMode);
    if (mr !== 0) return mr;
    if (trackDur && trackDur > 0) {
      const da = a.duration ? Math.abs(a.duration - trackDur) : 999;
      const db = b.duration ? Math.abs(b.duration - trackDur) : 999;
      if (Math.abs(da - db) >= 2) return da - db;
    }
    return a.sourceName.localeCompare(b.sourceName);
  });

  const sourceCounts: Record<ServerLyricsSourceId, number> = {
    lrclib: lrclibRes.status === 'fulfilled' ? lrclibRes.value.length : 0,
    netease: neteaseRes.status === 'fulfilled' ? neteaseRes.value.length : 0,
    kugou: kugouRes.status === 'fulfilled' ? kugouRes.value.length : 0,
    lyricsovh: ovhRes.status === 'fulfilled' ? ovhRes.value.length : 0,
  };

  return {
    status: 200,
    body: {
      candidates,
      triedSources: [...ORDERED_LYRICS_SOURCES],
      sourceCounts,
      rateLimited: rateLimitedSources.length > 0,
      rateLimitedSources,
      query: {
        title: queryTitle,
        artist: queryArtist,
        duration: trackDur,
      },
    },
  };
}

