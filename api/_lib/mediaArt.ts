export type MediaArtKind = 'artwork' | 'artist' | 'gif' | 'photo' | 'video';

export interface MediaArtItem {
  id: string;
  url: string;
  thumbUrl: string;
  title: string;
  source: 'iTunes' | 'Deezer' | 'Wikimedia' | 'GIPHY' | 'Tenor';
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

const REQUEST_TIMEOUT_MS = 6500;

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

export function upgradeItunesArtworkUrl(url: string, size = 1000): string {
  return url.replace(/\/\d+x\d+bb(\.[a-z]+)$/i, `/${size}x${size}bb$1`);
}

function cleanQueryText(raw: unknown, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isUnknownMeta(value: string): boolean {
  return !value || /^unknown(\s+(artist|album))?$/i.test(value);
}

function normalizeMatchTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

async function fetchJsonWithTimeout<T>(url: string, headers?: Record<string, string>): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'EchoVault/2.0 (offline music player)',
        ...headers,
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

interface ItunesSearchResult {
  results?: Array<{
    trackId?: number;
    collectionId?: number;
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    artworkUrl100?: string;
    artworkUrl60?: string;
    previewUrl?: string;
  }>;
}

async function fetchItunesArtwork(query: string): Promise<MediaArtItem[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=8`;
  const data = await fetchJsonWithTimeout<ItunesSearchResult>(url);
  if (!data?.results?.length) return [];

  const seen = new Set<string>();
  const items: MediaArtItem[] = [];
  for (const r of data.results) {
    const rawArt = sanitizeHttpsUrl(r.artworkUrl100 || r.artworkUrl60);
    if (!rawArt) continue;
    const hiRes = upgradeItunesArtworkUrl(rawArt, 1000);
    if (seen.has(hiRes)) continue;
    seen.add(hiRes);
    const thumb = upgradeItunesArtworkUrl(rawArt, 400);
    items.push({
      id: `itunes_${r.collectionId || r.trackId || items.length}`,
      url: hiRes,
      thumbUrl: thumb,
      title: [r.collectionName || r.trackName, r.artistName].filter(Boolean).join(' — ') || 'Artwork',
      source: 'iTunes',
      kind: 'artwork',
      width: 1000,
      height: 1000,
    });
    if (items.length >= 6) break;
  }
  return items;
}

async function fetchItunesMusicVideos(query: string, artist: string): Promise<MediaArtItem[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=musicVideo&limit=5`;
  const data = await fetchJsonWithTimeout<ItunesSearchResult>(url);
  if (!data?.results?.length) return [];

  const artistTokens = normalizeMatchTokens(artist);
  const seen = new Set<string>();
  const items: MediaArtItem[] = [];

  for (const r of data.results) {
    const previewUrl = sanitizeHttpsUrl(r.previewUrl);
    const rawArt = sanitizeHttpsUrl(r.artworkUrl100 || r.artworkUrl60);
    if (!previewUrl || !rawArt || seen.has(previewUrl)) continue;

    // Ensure the music video reasonably matches the artist when known
    if (artistTokens.length > 0 && r.artistName) {
      const lowerArtist = r.artistName.toLowerCase();
      const matched = artistTokens.some((tok) => lowerArtist.includes(tok));
      if (!matched) continue;
    }

    seen.add(previewUrl);
    items.push({
      id: `itunes_mv_${r.trackId || items.length}`,
      url: previewUrl,
      thumbUrl: upgradeItunesArtworkUrl(rawArt, 600),
      title: [r.trackName, r.artistName].filter(Boolean).join(' — ') || 'Visual',
      source: 'iTunes',
      kind: 'video',
    });
    if (items.length >= 3) break;
  }
  return items;
}

interface DeezerSearchResult {
  data?: Array<{
    id?: number;
    title?: string;
    artist?: {
      id?: number;
      name?: string;
      picture_medium?: string;
      picture_big?: string;
      picture_xl?: string;
    };
    album?: {
      id?: number;
      title?: string;
      cover_medium?: string;
      cover_big?: string;
      cover_xl?: string;
    };
  }>;
}

async function fetchDeezerArt(query: string): Promise<{ artwork: MediaArtItem[]; artists: MediaArtItem[] }> {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=8`;
  const data = await fetchJsonWithTimeout<DeezerSearchResult>(url);
  if (!data?.data?.length) return { artwork: [], artists: [] };

  const seenArt = new Set<string>();
  const seenArtist = new Set<string>();
  const artwork: MediaArtItem[] = [];
  const artists: MediaArtItem[] = [];

  for (const row of data.data) {
    const cover = sanitizeHttpsUrl(row.album?.cover_xl || row.album?.cover_big);
    if (cover && !seenArt.has(cover) && artwork.length < 6) {
      seenArt.add(cover);
      artwork.push({
        id: `deezer_alb_${row.album?.id || row.id || artwork.length}`,
        url: cover,
        thumbUrl: sanitizeHttpsUrl(row.album?.cover_medium || row.album?.cover_big) || cover,
        title: [row.album?.title || row.title, row.artist?.name].filter(Boolean).join(' — ') || 'Artwork',
        source: 'Deezer',
        kind: 'artwork',
        width: 1000,
        height: 1000,
      });
    }

    const artistPic = sanitizeHttpsUrl(row.artist?.picture_xl || row.artist?.picture_big);
    if (artistPic && !seenArtist.has(artistPic) && artists.length < 4) {
      seenArtist.add(artistPic);
      artists.push({
        id: `deezer_art_${row.artist?.id || artists.length}`,
        url: artistPic,
        thumbUrl: sanitizeHttpsUrl(row.artist?.picture_medium || row.artist?.picture_big) || artistPic,
        title: row.artist?.name || 'Artist',
        source: 'Deezer',
        kind: 'artist',
        width: 1000,
        height: 1000,
      });
    }
  }

  return { artwork, artists };
}

interface WikimediaQueryResponse {
  query?: {
    pages?: Record<
      string,
      {
        pageid?: number;
        title?: string;
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
          mime?: string;
          width?: number;
          height?: number;
        }>;
      }
    >;
  };
}

async function fetchWikimediaMedia(artistQuery: string, wantGif: boolean): Promise<MediaArtItem[]> {
  if (!artistQuery) return [];
  const requiredTokens = normalizeMatchTokens(artistQuery);
  const gsrsearch = wantGif ? `filemime:image/gif ${artistQuery}` : artistQuery;
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6',
    gsrlimit: wantGif ? '8' : '6',
    gsrsearch,
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    iiurlwidth: '600',
    format: 'json',
    origin: '*',
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const data = await fetchJsonWithTimeout<WikimediaQueryResponse>(url);
  const pages = data?.query?.pages;
  if (!pages) return [];

  const items: MediaArtItem[] = [];
  const seen = new Set<string>();
  for (const page of Object.values(pages)) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = (info.mime || '').toLowerCase();
    const isGif = mime === 'image/gif';
    const isImage =
      mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp';
    if (wantGif ? !isGif : !isImage) continue;
    if ((info.width ?? 0) < 180 || (info.height ?? 0) < 180) continue;

    const cleanTitle = (page.title || '')
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/_/g, ' ')
      .trim()
      .slice(0, 80);

    // Filter out unrelated matches for GIF searches
    if (wantGif && requiredTokens.length > 0) {
      const lowerTitle = cleanTitle.toLowerCase();
      const matched = requiredTokens.every((tok) => lowerTitle.includes(tok));
      if (!matched) continue;
    }

    const fullUrl = sanitizeHttpsUrl(info.url);
    if (!fullUrl || seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    const thumbUrl = isGif ? fullUrl : sanitizeHttpsUrl(info.thumburl) || fullUrl;

    items.push({
      id: `wm_${page.pageid || items.length}`,
      url: fullUrl,
      thumbUrl,
      title: cleanTitle || (isGif ? 'GIF' : 'Photo'),
      source: 'Wikimedia',
      kind: isGif ? 'gif' : 'photo',
      width: info.width,
      height: info.height,
    });
    if (items.length >= 6) break;
  }
  return items;
}

interface GiphyResponse {
  data?: Array<{
    id?: string;
    title?: string;
    images?: {
      original?: { url?: string; width?: string; height?: string };
      fixed_width?: { url?: string; width?: string; height?: string };
      downsized?: { url?: string; width?: string; height?: string };
    };
  }>;
}

async function fetchOptionalGiphyGifs(query: string): Promise<MediaArtItem[]> {
  const apiKey = (process.env.GIPHY_API_KEY || '').trim();
  if (!apiKey || !query) return [];
  const params = new URLSearchParams({
    api_key: apiKey,
    q: query,
    limit: '8',
    rating: 'pg-13',
    lang: 'en',
  });
  const data = await fetchJsonWithTimeout<GiphyResponse>(
    `https://api.giphy.com/v1/gifs/search?${params.toString()}`
  );
  if (!data?.data?.length) return [];

  const items: MediaArtItem[] = [];
  const seen = new Set<string>();
  for (const g of data.data) {
    const full = sanitizeHttpsUrl(g.images?.downsized?.url || g.images?.original?.url);
    const thumb = sanitizeHttpsUrl(g.images?.fixed_width?.url) || full;
    if (!full || !thumb || seen.has(full)) continue;
    seen.add(full);
    items.push({
      id: `giphy_${g.id || items.length}`,
      url: full,
      thumbUrl: thumb,
      title: (g.title || 'GIF').trim().slice(0, 80),
      source: 'GIPHY',
      kind: 'gif',
      width: Number(g.images?.downsized?.width || g.images?.original?.width) || undefined,
      height: Number(g.images?.downsized?.height || g.images?.original?.height) || undefined,
    });
    if (items.length >= 6) break;
  }
  return items;
}

interface TenorResponse {
  results?: Array<{
    id?: string;
    title?: string;
    content_description?: string;
    media_formats?: {
      gif?: { url?: string; dims?: number[] };
      tinygif?: { url?: string; dims?: number[] };
      mediumgif?: { url?: string; dims?: number[] };
    };
  }>;
}

async function fetchOptionalTenorGifs(query: string): Promise<MediaArtItem[]> {
  const apiKey = (process.env.TENOR_API_KEY || '').trim();
  if (!apiKey || !query) return [];
  const params = new URLSearchParams({
    key: apiKey,
    q: query,
    limit: '8',
    media_filter: 'gif,mediumgif,tinygif',
    contentfilter: 'medium',
  });
  const data = await fetchJsonWithTimeout<TenorResponse>(
    `https://tenor.googleapis.com/v2/search?${params.toString()}`
  );
  if (!data?.results?.length) return [];

  const items: MediaArtItem[] = [];
  const seen = new Set<string>();
  for (const g of data.results) {
    const full = sanitizeHttpsUrl(
      g.media_formats?.mediumgif?.url || g.media_formats?.gif?.url
    );
    const thumb = sanitizeHttpsUrl(g.media_formats?.tinygif?.url) || full;
    if (!full || !thumb || seen.has(full)) continue;
    seen.add(full);
    const dims = g.media_formats?.mediumgif?.dims || g.media_formats?.gif?.dims;
    items.push({
      id: `tenor_${g.id || items.length}`,
      url: full,
      thumbUrl: thumb,
      title: (g.title || g.content_description || 'GIF').trim().slice(0, 80),
      source: 'Tenor',
      kind: 'gif',
      width: Array.isArray(dims) ? dims[0] : undefined,
      height: Array.isArray(dims) ? dims[1] : undefined,
    });
    if (items.length >= 6) break;
  }
  return items;
}

/**
 * Fetches song artwork, artist photos, GIFs, and looping music-video clips from public internet sources.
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

  const gifQuery = [artist, title].filter(Boolean).join(' ').trim() || query;
  const artistQuery = artist;

  const [itunesArt, itunesVideos, deezerData, wikiPhotos, wikiGifs, giphyGifs, tenorGifs] =
    await Promise.all([
      fetchItunesArtwork(query),
      fetchItunesMusicVideos(query, artist),
      fetchDeezerArt(query),
      artistQuery ? fetchWikimediaMedia(artistQuery, false) : Promise.resolve([]),
      artistQuery ? fetchWikimediaMedia(artistQuery, true) : Promise.resolve([]),
      fetchOptionalGiphyGifs(gifQuery),
      fetchOptionalTenorGifs(gifQuery),
    ]);

  const dedupe = (items: MediaArtItem[]): MediaArtItem[] => {
    const seen = new Set<string>();
    const out: MediaArtItem[] = [];
    for (const item of items) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      out.push(item);
    }
    return out;
  };

  const artwork = dedupe([...itunesArt, ...deezerData.artwork]);
  const images = dedupe([...deezerData.artists, ...wikiPhotos]);
  const gifs = dedupe([...giphyGifs, ...tenorGifs, ...itunesVideos, ...wikiGifs]);

  const sources = Array.from(
    new Set([...artwork, ...images, ...gifs].map((item) => item.source))
  );

  return {
    status: 200,
    body: {
      artwork,
      images,
      gifs,
      sources,
      query,
    },
  };
}
