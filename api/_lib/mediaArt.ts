import { spotdlFetchArtwork } from './spotdlBridge.js';

export type MediaArtKind = 'artwork' | 'artist' | 'gif' | 'photo' | 'video';

export interface MediaArtItem {
  id: string;
  url: string;
  thumbUrl: string;
  title: string;
  source: 'Spotify' | 'YouTube';
  kind: MediaArtKind;
  width?: number;
  height?: number;
}

export interface MediaArtResponse {
  artwork: MediaArtItem[];
  images: MediaArtItem[];
  gifs: MediaArtItem[];
  sources: string[];
  query: string;
}

const REQUEST_TIMEOUT_MS = 7000;

const SPOTIFY_IMAGE_HOSTS = new Set([
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
]);

const YOUTUBE_IMAGE_HOSTS = new Set([
  'i.ytimg.com',
  'i1.ytimg.com',
  'i2.ytimg.com',
  'i3.ytimg.com',
  'i4.ytimg.com',
  'img.youtube.com',
  'yt3.googleusercontent.com',
  'lh3.googleusercontent.com',
  'yt3.ggpht.com',
]);

export function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isOfficialSpotifyImageUrl(raw: string): boolean {
  const safe = sanitizeHttpsUrl(raw);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    return SPOTIFY_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isOfficialYouTubeImageUrl(raw: string): boolean {
  const safe = sanitizeHttpsUrl(raw);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    return YOUTUBE_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Upgrades official YouTube / YouTube Music thumbnail URLs to high resolution
 * and strips expiring query params from i.ytimg.com video thumbnails.
 */
export function upgradeYouTubeArtworkUrl(
  url: string,
  size = 1000,
  isPortrait = false
): string {
  const safe = sanitizeHttpsUrl(url);
  if (!safe) return url;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'yt3.googleusercontent.com' ||
      host === 'lh3.googleusercontent.com' ||
      host === 'yt3.ggpht.com'
    ) {
      const base = `${parsed.origin}${parsed.pathname}`.replace(/=[^=]*$/, '');
      const crop = isPortrait ? '-p' : '';
      return `${base}=w${size}-h${size}${crop}-l90-rj`;
    }
    if (host.endsWith('ytimg.com') || host === 'img.youtube.com') {
      const match = parsed.pathname.match(/^\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,})\//);
      if (match) {
        const file = size >= 640 ? 'maxresdefault.jpg' : 'hqdefault.jpg';
        return `https://i.ytimg.com/vi/${match[1]}/${file}`;
      }
      return `${parsed.origin}${parsed.pathname}`;
    }
    return safe;
  } catch {
    return safe;
  }
}

function cleanQueryText(raw: unknown, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isUnknownMeta(value: string): boolean {
  return !value || /^unknown(\s+(artist|album))?$/i.test(value);
}

const NOISE_WORDS = new Set([
  'official',
  'music',
  'video',
  'audio',
  'lyric',
  'lyrics',
  'visualizer',
  'hd',
  '4k',
  'hq',
  'mv',
  'pv',
  'topic',
  'vevo',
  'explicit',
  'clean',
  'version',
  'ver',
  'feat',
  'ft',
  'featuring',
  'the',
  'and',
]);

const UNWANTED_VARIANT_WORDS = [
  'reaction',
  'reacts',
  'tutorial',
  'lesson',
  'karaoke',
  'cover',
  'piano',
  'guitar',
  'drum',
  'bass',
  '8d',
  'parody',
  'mashup',
  'interview',
  'behind the scenes',
  'live on',
  'live at',
  'extended',
  'hour loop',
  '1 hour',
  '10 hours',
  'translate',
  'subtitles',
  'traducida',
];

function stripDiacritics(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeMatchTokens(value: string, dropNoise = true): string[] {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => {
      if (!t) return false;
      if (dropNoise && NOISE_WORDS.has(t)) return false;
      // Allow single-character CJK tokens while requiring >= 2 chars for Latin noise
      return t.length >= 2 || /[^\x00-\x7F]/.test(t);
    });
}

function isExactTitleSubstring(haystack: string, needle: string): boolean {
  const h = stripDiacritics(haystack).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
  const n = stripDiacritics(needle).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
  return Boolean(n && h.includes(n));
}

export function matchesTrackStrictly(
  candidateTitle: string,
  candidateArtistOrChannel: string,
  targetTitle: string,
  targetArtist: string
): boolean {
  const lowerCandTitle = stripDiacritics(candidateTitle).toLowerCase();
  const lowerTargetTitle = stripDiacritics(targetTitle).toLowerCase();

  // Reject reactions/tutorials/covers/extended edits unless the target song itself asks for them
  for (const banned of UNWANTED_VARIANT_WORDS) {
    if (lowerCandTitle.includes(banned) && !lowerTargetTitle.includes(banned)) {
      return false;
    }
  }

  const targetTitleTokens = normalizeMatchTokens(targetTitle, true);
  const candTitleTokens = new Set(normalizeMatchTokens(candidateTitle, false));

  if (targetTitleTokens.length > 0) {
    let matchedTitle = 0;
    for (const tok of targetTitleTokens) {
      if (candTitleTokens.has(tok) || lowerCandTitle.includes(tok)) {
        matchedTitle++;
      }
    }
    const minRequired =
      targetTitleTokens.length <= 2
        ? targetTitleTokens.length
        : Math.ceil(targetTitleTokens.length * 0.75);
    if (matchedTitle < minRequired && !isExactTitleSubstring(candidateTitle, targetTitle)) {
      return false;
    }
  }

  const cleanArtist = isUnknownMeta(targetArtist) ? '' : targetArtist;
  if (cleanArtist) {
    const artistTokens = normalizeMatchTokens(cleanArtist, true);
    if (artistTokens.length > 0) {
      const combined = stripDiacritics(`${candidateArtistOrChannel} ${candidateTitle}`).toLowerCase();
      const candArtistTokens = new Set(normalizeMatchTokens(candidateArtistOrChannel, false));
      let matchedArtist = 0;
      for (const tok of artistTokens) {
        if (candArtistTokens.has(tok) || combined.includes(tok)) {
          matchedArtist++;
        }
      }
      const minArtistReq =
        artistTokens.length <= 2 ? artistTokens.length : Math.ceil(artistTokens.length * 0.65);
      if (
        matchedArtist < minArtistReq &&
        !isExactTitleSubstring(`${candidateArtistOrChannel} ${candidateTitle}`, cleanArtist)
      ) {
        return false;
      }
    }
  }

  return true;
}

export function matchesArtistStrictly(candidateName: string, targetArtist: string): boolean {
  const cleanTarget = isUnknownMeta(targetArtist) ? '' : targetArtist.trim();
  if (!cleanTarget || !candidateName.trim()) return false;
  const a = stripDiacritics(candidateName).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
  const b = stripDiacritics(cleanTarget).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const aTokens = normalizeMatchTokens(a, true);
  const bTokens = normalizeMatchTokens(b, true);
  if (bTokens.length === 0) return false;
  return bTokens.every((tok) => aTokens.includes(tok));
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; EchoVault/2.0)',
        ...init?.headers,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// =========================================================================
// 1. Official Spotify Web API (when SPOTIFY_CLIENT_ID + SECRET are configured)
// =========================================================================

let cachedSpotifyToken: { token: string; expiresAt: number } | null = null;

async function getSpotifyAccessToken(): Promise<string | null> {
  const clientId = (process.env.SPOTIFY_CLIENT_ID || '').trim();
  const clientSecret = (process.env.SPOTIFY_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;

  if (cachedSpotifyToken && Date.now() < cachedSpotifyToken.expiresAt - 60_000) {
    return cachedSpotifyToken.token;
  }

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const data = await fetchJsonWithTimeout<{ access_token?: string; expires_in?: number }>(
    'https://accounts.spotify.com/api/token',
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    }
  );
  if (!data?.access_token) return null;
  cachedSpotifyToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
  };
  return cachedSpotifyToken.token;
}

interface SpotifyImage {
  url?: string;
  width?: number;
  height?: number;
}

interface SpotifySearchResponse {
  tracks?: {
    items?: Array<{
      id?: string;
      name?: string;
      artists?: Array<{ name?: string }>;
      album?: { name?: string; images?: SpotifyImage[] };
    }>;
  };
  artists?: {
    items?: Array<{
      id?: string;
      name?: string;
      images?: SpotifyImage[];
    }>;
  };
}

async function fetchSpotifyOfficialMedia(
  title: string,
  artist: string
): Promise<{ artwork: MediaArtItem[]; images: MediaArtItem[] }> {
  const token = await getSpotifyAccessToken();
  if (!token) {
    // Fallback to local spotDL (SpotipyFree) when official API credentials aren't configured.
    const freeRes = await spotdlFetchArtwork(title, artist);
    const artwork: MediaArtItem[] = [];
    const seen = new Set<string>();
    for (const item of freeRes.artwork) {
      if (!matchesTrackStrictly(item.trackName || '', item.artistName || '', title, artist)) continue;
      const fullUrl = sanitizeHttpsUrl(item.url);
      const thumbUrl = sanitizeHttpsUrl(item.thumbUrl) || fullUrl;
      if (!fullUrl || !isOfficialSpotifyImageUrl(fullUrl) || seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      artwork.push({
        id: item.id,
        url: fullUrl,
        thumbUrl: thumbUrl && isOfficialSpotifyImageUrl(thumbUrl) ? thumbUrl : fullUrl,
        title: [item.albumName || item.trackName, item.artistName].filter(Boolean).join(' — '),
        source: 'Spotify',
        kind: 'artwork',
        width: item.width || 640,
        height: item.height || 640,
      });
      if (artwork.length >= 6) break;
    }
    return { artwork, images: [] };
  }

  const q = [title ? `track:${title}` : '', artist ? `artist:${artist}` : '']
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!q) return { artwork: [], images: [] };

  const data = await fetchJsonWithTimeout<SpotifySearchResponse>(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track,artist&limit=6`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!data) return { artwork: [], images: [] };

  const artwork: MediaArtItem[] = [];
  const images: MediaArtItem[] = [];
  const seen = new Set<string>();

  for (const t of data.tracks?.items || []) {
    const tArtist = (t.artists || []).map((a) => a.name || '').join(' ');
    if (!matchesTrackStrictly(t.name || '', tArtist, title, artist)) continue;
    const imgs = t.album?.images || [];
    const largest = imgs[0];
    const thumb = imgs[Math.min(1, imgs.length - 1)] || largest;
    const fullUrl = sanitizeHttpsUrl(largest?.url);
    const thumbUrl = sanitizeHttpsUrl(thumb?.url) || fullUrl;
    if (!fullUrl || !isOfficialSpotifyImageUrl(fullUrl) || seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    artwork.push({
      id: `sp_trk_${t.id || artwork.length}`,
      url: fullUrl,
      thumbUrl: thumbUrl && isOfficialSpotifyImageUrl(thumbUrl) ? thumbUrl : fullUrl,
      title: [t.album?.name || t.name, (t.artists || []).map((a) => a.name).filter(Boolean).join(', ')]
        .filter(Boolean)
        .join(' — '),
      source: 'Spotify',
      kind: 'artwork',
      width: largest?.width || 640,
      height: largest?.height || 640,
    });
    if (artwork.length >= 6) break;
  }

  if (artist) {
    for (const a of data.artists?.items || []) {
      if (!matchesArtistStrictly(a.name || '', artist)) continue;
      const imgs = a.images || [];
      const largest = imgs[0];
      const thumb = imgs[Math.min(1, imgs.length - 1)] || largest;
      const fullUrl = sanitizeHttpsUrl(largest?.url);
      const thumbUrl = sanitizeHttpsUrl(thumb?.url) || fullUrl;
      if (!fullUrl || !isOfficialSpotifyImageUrl(fullUrl) || seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      images.push({
        id: `sp_art_${a.id || images.length}`,
        url: fullUrl,
        thumbUrl: thumbUrl && isOfficialSpotifyImageUrl(thumbUrl) ? thumbUrl : fullUrl,
        title: a.name || artist,
        source: 'Spotify',
        kind: 'artist',
        width: largest?.width || 640,
        height: largest?.height || 640,
      });
      if (images.length >= 4) break;
    }
  }

  return { artwork, images };
}

// =========================================================================
// 2. Official YouTube Data API v3 (when YOUTUBE_API_KEY is configured)
// =========================================================================

interface YouTubeApiSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      thumbnails?: {
        maxres?: { url?: string; width?: number; height?: number };
        standard?: { url?: string; width?: number; height?: number };
        high?: { url?: string; width?: number; height?: number };
        medium?: { url?: string; width?: number; height?: number };
      };
    };
  }>;
}

async function fetchYouTubeDataApiArtwork(
  title: string,
  artist: string
): Promise<MediaArtItem[]> {
  const apiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (!apiKey) return [];
  const query = [artist, title].filter(Boolean).join(' ').trim();
  if (!query) return [];

  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoCategoryId: '10',
    maxResults: '8',
    q: query,
    key: apiKey,
  });

  const data = await fetchJsonWithTimeout<YouTubeApiSearchResponse>(
    `https://www.googleapis.com/youtube/v3/search?${params.toString()}`
  );
  if (!data?.items?.length) return [];

  const items: MediaArtItem[] = [];
  const seen = new Set<string>();

  for (const row of data.items) {
    const vid = row.id?.videoId;
    const snip = row.snippet;
    if (!vid || !snip) continue;
    const candTitle = snip.title || '';
    const channel = snip.channelTitle || '';
    if (!matchesTrackStrictly(candTitle, channel, title, artist)) continue;

    const rawThumb =
      snip.thumbnails?.maxres?.url ||
      snip.thumbnails?.standard?.url ||
      snip.thumbnails?.high?.url ||
      snip.thumbnails?.medium?.url ||
      `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

    const cleanUrl = upgradeYouTubeArtworkUrl(rawThumb, 1280, false);
    const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 480, false);
    if (!isOfficialYouTubeImageUrl(cleanUrl) || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);

    items.push({
      id: `yt_api_${vid}`,
      url: cleanUrl,
      thumbUrl: isOfficialYouTubeImageUrl(thumbUrl) ? thumbUrl : cleanUrl,
      title: candTitle || title,
      source: 'YouTube',
      kind: 'artwork',
    });
    if (items.length >= 4) break;
  }

  return items;
}

// =========================================================================
// 3. Official YouTube Music public endpoint (key-free square album covers & artist portraits)
// =========================================================================

interface YtMusicRun {
  text?: string;
}

interface YtMusicThumb {
  url?: string;
  width?: number;
  height?: number;
}

interface YtMusicNode {
  musicCardShelfRenderer?: {
    title?: { runs?: YtMusicRun[] };
    subtitle?: { runs?: YtMusicRun[] };
    thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtMusicThumb[] } } };
  };
  musicResponsiveListItemRenderer?: {
    flexColumns?: Array<{
      musicResponsiveListItemFlexColumnRenderer?: {
        text?: { runs?: YtMusicRun[] };
      };
    }>;
    thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: YtMusicThumb[] } } };
  };
  [key: string]: unknown;
}

function extractRunsText(runs?: YtMusicRun[]): string {
  if (!Array.isArray(runs)) return '';
  return runs.map((r) => r.text || '').join('').trim();
}

function isSquareGoogleArt(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'yt3.googleusercontent.com' || host === 'lh3.googleusercontent.com' || host === 'yt3.ggpht.com';
  } catch {
    return false;
  }
}

async function fetchYouTubeMusicOfficialMedia(
  title: string,
  artist: string
): Promise<{ artwork: MediaArtItem[]; images: MediaArtItem[] }> {
  const query = [artist, title].filter(Boolean).join(' ').trim();
  if (!query) return { artwork: [], images: [] };

  const data = await fetchJsonWithTimeout<YtMusicNode>(
    'https://music.youtube.com/youtubei/v1/search?prettyPrint=false',
    {
      method: 'POST',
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
      }),
    }
  );
  if (!data) return { artwork: [], images: [] };

  const squareCovers: MediaArtItem[] = [];
  const videoThumbs: MediaArtItem[] = [];
  const artistPics: MediaArtItem[] = [];
  const seen = new Set<string>();

  const pushVideoThumb = (candTitle: string, channelOrSub: string, rawThumb: string, idx: number) => {
    if (!matchesTrackStrictly(candTitle, channelOrSub, title, artist)) return;
    // Prefer official / VEVO / Topic / artist-matching channels for video thumbnails
    const cleanUrl = upgradeYouTubeArtworkUrl(rawThumb, 640, false);
    const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 480, false);
    if (!isOfficialYouTubeImageUrl(cleanUrl) || seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    videoThumbs.push({
      id: `ytm_vid_${idx}_${videoThumbs.length}`,
      url: cleanUrl,
      thumbUrl: isOfficialYouTubeImageUrl(thumbUrl) ? thumbUrl : cleanUrl,
      title: candTitle,
      source: 'YouTube',
      kind: 'artwork',
    });
  };

  let visited = 0;
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object' || visited > 2500) return;
    visited++;

    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }

    const obj = node as YtMusicNode;

    if (obj.musicCardShelfRenderer) {
      const m = obj.musicCardShelfRenderer;
      const candTitle = extractRunsText(m.title?.runs);
      const subtitle = extractRunsText(m.subtitle?.runs);
      const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const rawThumb = thumbs[thumbs.length - 1]?.url || '';
      if (candTitle && rawThumb) {
        if (/^song\b/i.test(subtitle) && isSquareGoogleArt(rawThumb)) {
          const metaArtist = subtitle.replace(/^song\s*[•·-]\s*/i, '').trim();
          if (matchesTrackStrictly(candTitle, metaArtist, title, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, false);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, false);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              squareCovers.push({
                id: `ytm_card_song_${squareCovers.length}`,
                url: fullUrl,
                thumbUrl,
                title: [candTitle, metaArtist].filter(Boolean).join(' — '),
                source: 'YouTube',
                kind: 'artwork',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (/^album\b|^single\b|^ep\b/i.test(subtitle) && isSquareGoogleArt(rawThumb)) {
          const metaArtist = subtitle.replace(/^(album|single|ep)\s*[•·-]\s*/i, '').trim();
          if (matchesArtistStrictly(metaArtist, artist) && matchesTrackStrictly(candTitle, metaArtist, title, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, false);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, false);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              squareCovers.push({
                id: `ytm_card_alb_${squareCovers.length}`,
                url: fullUrl,
                thumbUrl,
                title: [candTitle, metaArtist].filter(Boolean).join(' — '),
                source: 'YouTube',
                kind: 'artwork',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (/^artist\b/i.test(subtitle) && isSquareGoogleArt(rawThumb) && artist) {
          if (matchesArtistStrictly(candTitle, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, true);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, true);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              artistPics.push({
                id: `ytm_card_art_${artistPics.length}`,
                url: fullUrl,
                thumbUrl,
                title: candTitle,
                source: 'YouTube',
                kind: 'artist',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (/official|video/i.test(subtitle + ' ' + candTitle) && !isSquareGoogleArt(rawThumb)) {
          pushVideoThumb(candTitle, subtitle, rawThumb, visited);
        }
      }
    }

    if (obj.musicResponsiveListItemRenderer) {
      const m = obj.musicResponsiveListItemRenderer;
      const cols = (m.flexColumns || []).map((c) =>
        extractRunsText(c.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
      );
      const candTitle = cols[0] || '';
      const metaLine = cols[1] || '';
      const thumbs = m.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
      const rawThumb = thumbs[thumbs.length - 1]?.url || '';

      if (candTitle && rawThumb) {
        if (/^song\b/i.test(metaLine) && isSquareGoogleArt(rawThumb)) {
          const metaArtist = metaLine.replace(/^song\s*[•·-]\s*/i, '').trim();
          if (matchesTrackStrictly(candTitle, metaArtist, title, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, false);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, false);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              squareCovers.push({
                id: `ytm_song_${squareCovers.length}`,
                url: fullUrl,
                thumbUrl,
                title: [candTitle, metaArtist].filter(Boolean).join(' — '),
                source: 'YouTube',
                kind: 'artwork',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (/^artist\b/i.test(metaLine) && isSquareGoogleArt(rawThumb) && artist) {
          if (matchesArtistStrictly(candTitle, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, true);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, true);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              artistPics.push({
                id: `ytm_art_${artistPics.length}`,
                url: fullUrl,
                thumbUrl,
                title: candTitle,
                source: 'YouTube',
                kind: 'artist',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (/^album\b|^single\b|^ep\b/i.test(metaLine) && isSquareGoogleArt(rawThumb)) {
          const metaArtist = metaLine.replace(/^(album|single|ep)\s*[•·-]\s*/i, '').trim();
          if (matchesTrackStrictly(candTitle, metaArtist, title, artist)) {
            const fullUrl = upgradeYouTubeArtworkUrl(rawThumb, 1000, false);
            const thumbUrl = upgradeYouTubeArtworkUrl(rawThumb, 400, false);
            if (isOfficialYouTubeImageUrl(fullUrl) && !seen.has(fullUrl)) {
              seen.add(fullUrl);
              squareCovers.push({
                id: `ytm_alb_${squareCovers.length}`,
                url: fullUrl,
                thumbUrl,
                title: [candTitle, metaArtist].filter(Boolean).join(' — '),
                source: 'YouTube',
                kind: 'artwork',
                width: 1000,
                height: 1000,
              });
            }
          }
        } else if (
          /official\s*(music\s*)?(video|audio|lyric|visualizer)|vevo|topic/i.test(
            `${candTitle} ${metaLine}`
          ) &&
          !isSquareGoogleArt(rawThumb)
        ) {
          pushVideoThumb(candTitle, metaLine, rawThumb, visited);
        }
      }
    }

    for (const v of Object.values(obj)) {
      walk(v);
    }
  };

  walk(data);

  return {
    artwork: [...squareCovers.slice(0, 6), ...videoThumbs.slice(0, 3)],
    images: artistPics.slice(0, 4),
  };
}

/**
 * Fetches official song cover artwork and artist pictures strictly from Spotify and YouTube / YouTube Music.
 * Never returns unrelated images, Wikimedia files, GIFs, or third-party sites.
 * Never calls Gemini.
 */
export async function fetchMediaArtPayload(input: Record<string, unknown>): Promise<{
  status: number;
  body: MediaArtResponse | { error: string };
}> {
  const title = cleanQueryText(input.title, 120);
  const artistRaw = cleanQueryText(input.artist, 100);
  const albumRaw = cleanQueryText(input.album, 100);
  const artist = isUnknownMeta(artistRaw) ? '' : artistRaw;
  const album = isUnknownMeta(albumRaw) ? '' : albumRaw;

  const query = [artist, title].filter(Boolean).join(' ').trim() || album;
  if (!query) {
    return { status: 400, body: { error: 'Track title or artist is required.' } };
  }

  const [spotifyData, ytMusicData, ytApiArt] = await Promise.all([
    fetchSpotifyOfficialMedia(title, artist),
    fetchYouTubeMusicOfficialMedia(title, artist),
    fetchYouTubeDataApiArtwork(title, artist),
  ]);

  const dedupe = (items: MediaArtItem[]): MediaArtItem[] => {
    const seen = new Set<string>();
    const out: MediaArtItem[] = [];
    for (const item of items) {
      if (seen.has(item.url)) continue;
      const allowed =
        item.source === 'Spotify'
          ? isOfficialSpotifyImageUrl(item.url)
          : isOfficialYouTubeImageUrl(item.url);
      if (!allowed) continue;
      seen.add(item.url);
      out.push(item);
    }
    return out;
  };

  // Prioritize official square album covers (Spotify -> YouTube Music -> YouTube Data API thumbnails)
  const artwork = dedupe([...spotifyData.artwork, ...ytMusicData.artwork, ...ytApiArt]);
  const images = dedupe([...spotifyData.images, ...ytMusicData.images]);
  const sources = Array.from(new Set([...artwork, ...images].map((item) => item.source)));

  return {
    status: 200,
    body: {
      artwork,
      images,
      gifs: [],
      sources,
      query,
    },
  };
}
