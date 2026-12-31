export interface SpotifyTrackItem {
  id: string;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  year: number | null;
  duration: number;
  coverUrl: string | null;
  url: string | null;
  downloadUrl: string | null;
  explicit: boolean;
  isrc: string | null;
  genres: string[];
  source: 'spotify' | 'ytmusic';
}

export interface SpotifySearchResponse {
  available: boolean;
  tracks: SpotifyTrackItem[];
  source?: 'spotify' | 'ytmusic' | 'none';
  warning?: string;
  error?: string;
}

export interface SpotifyResolveResponse {
  available: boolean;
  kind?: 'track' | 'album' | 'playlist' | 'artist' | 'search';
  name?: string;
  url?: string;
  coverUrl?: string | null;
  tracks: SpotifyTrackItem[];
  error?: string;
  detail?: string;
}

export interface DownloadedSpotifyPayload {
  file: File;
  metadata: SpotifyTrackItem & {
    lyrics?: string;
    lyricsSynced?: boolean;
    format?: string;
    fileName?: string;
  };
}

export function isSpotifyOrYtmUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  return (
    /(?:https?:\/\/)?open\.spotify\.com\/(?:intl-\w+\/)?(?:track|album|playlist|artist)\//i.test(s) ||
    /(?:https?:\/\/)?spotify\.link\//i.test(s) ||
    /(?:https?:\/\/)?music\.youtube\.com\/watch\?v=/i.test(s) ||
    /(?:https?:\/\/)?(?:www\.|music\.)?youtube\.com\/playlist\?list=/i.test(s) ||
    /(?:https?:\/\/)?(?:www\.|music\.)?youtube\.com\/browse\/VLPL/i.test(s)
  );
}

function decodeBase64UrlJson<T>(encoded: string): T | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function searchSpotifyCatalog(
  query: string,
  signal?: AbortSignal,
  limit = 10
): Promise<SpotifySearchResponse> {
  const res = await fetch(
    `/api/spotify/search?q=${encodeURIComponent(query.trim())}&limit=${limit}`,
    { signal }
  );
  const data = (await res.json().catch(() => ({}))) as Partial<SpotifySearchResponse>;
  if (!res.ok) {
    return {
      available: res.status !== 503 && data.available !== false,
      tracks: [],
      error: data.error || `Search failed (HTTP ${res.status}).`,
    };
  }
  return {
    available: data.available !== false,
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
    source: data.source,
    warning: data.warning,
  };
}

export async function resolveSpotifyUrl(
  query: string,
  signal?: AbortSignal
): Promise<SpotifyResolveResponse> {
  const res = await fetch('/api/spotify/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: query.trim() }),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SpotifyResolveResponse>;
  if (!res.ok) {
    return {
      available: res.status !== 503 && data.available !== false,
      tracks: [],
      error: data.error || data.detail || `Could not resolve URL (HTTP ${res.status}).`,
    };
  }
  return {
    available: data.available !== false,
    kind: data.kind,
    name: data.name,
    url: data.url,
    coverUrl: data.coverUrl ?? null,
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
  };
}

export async function downloadSpotifyTrackFile(
  item: SpotifyTrackItem,
  format: 'mp3' | 'm4a' | 'flac' | 'opus' | 'ogg' | 'wav' = 'mp3'
): Promise<DownloadedSpotifyPayload> {
  const res = await fetch('/api/spotify/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: item.url,
      downloadUrl: item.downloadUrl,
      title: item.title,
      artist: item.artist,
      artists: item.artists,
      album: item.album,
      year: item.year,
      duration: item.duration,
      coverUrl: item.coverUrl,
      isrc: item.isrc,
      genres: item.genres,
      format,
      includeLyrics: false,
    }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
    throw new Error(errBody.error || errBody.detail || `Download failed (HTTP ${res.status}).`);
  }

  const headerMeta = res.headers.get('X-EchoVault-Track');
  const parsedMeta = headerMeta
    ? decodeBase64UrlJson<DownloadedSpotifyPayload['metadata']>(headerMeta)
    : null;

  const mimeType = res.headers.get('Content-Type') || 'audio/mpeg';
  const blob = await res.blob();

  const safeBase = `${item.artist || 'Unknown Artist'} - ${item.title || 'Track'}`
    .replace(/[<>:"/\\|?*]+/g, '')
    .trim();
  const fallbackName = `${safeBase || 'track'}.${format}`;
  const fileName = parsedMeta?.fileName || fallbackName;
  const file = new File([blob], fileName, { type: mimeType });

  return {
    file,
    metadata: {
      ...item,
      ...(parsedMeta || {}),
      fileName,
    },
  };
}

export async function parseSpotdlSaveFile(file: File): Promise<SpotifyTrackItem[]> {
  const raw = await file.text();
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid .spotdl file format.');
  }

  const items: SpotifyTrackItem[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i] as Record<string, unknown>;
    if (!entry || typeof entry !== 'object') continue;
    const title = typeof entry.name === 'string' ? entry.name.trim() : '';
    const artists = Array.isArray(entry.artists)
      ? entry.artists.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      : [];
    const primaryArtist =
      typeof entry.artist === 'string' && entry.artist.trim()
        ? entry.artist.trim()
        : artists[0] || 'Unknown Artist';
    if (!title && typeof entry.url !== 'string') continue;

    const url = typeof entry.url === 'string' ? entry.url : null;
    const downloadUrl = typeof entry.download_url === 'string' ? entry.download_url : null;
    const songId =
      typeof entry.song_id === 'string' && entry.song_id
        ? entry.song_id
        : url || downloadUrl || `spotdl_${i}`;

    items.push({
      id: `spotify:${songId}`,
      title: title || 'Untitled Track',
      artist: artists.length > 0 ? artists.join(', ') : primaryArtist,
      artists: artists.length > 0 ? artists : [primaryArtist],
      album: typeof entry.album_name === 'string' && entry.album_name ? entry.album_name : 'Singles',
      year: typeof entry.year === 'number' ? entry.year : null,
      duration: typeof entry.duration === 'number' ? entry.duration : 0,
      coverUrl: typeof entry.cover_url === 'string' ? entry.cover_url : null,
      url,
      downloadUrl,
      explicit: Boolean(entry.explicit),
      isrc: typeof entry.isrc === 'string' ? entry.isrc : null,
      genres: Array.isArray(entry.genres)
        ? entry.genres.filter((g): g is string => typeof g === 'string')
        : [],
      source: url && url.includes('spotify') ? 'spotify' : 'ytmusic',
    });
  }
  return items;
}
