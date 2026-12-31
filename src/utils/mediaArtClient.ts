import { deleteMetaFlag, getCachedMetaJson, setCachedMetaJson } from '../db/vaultDb';
import type { TrackRecord } from '../types/music';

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

export interface MediaArtResult {
  artwork: MediaArtItem[];
  images: MediaArtItem[];
  gifs: MediaArtItem[];
  sources: string[];
  query: string;
  fromCache?: boolean;
  cachedAt?: number;
}

export interface TrackCanvasMedia {
  trackId: string;
  kind: 'image' | 'gif' | 'video';
  src: string;
  label: string;
  source: 'custom' | 'internet';
  updatedAt: number;
}

// Bumped to v2 so previously cached non-Spotify/non-YouTube images are discarded immediately.
const ART_CACHE_PREFIX = 'media_art_v2::';
const CANVAS_META_PREFIX = 'track_canvas_v1::';
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days offline cache

const OFFICIAL_IMAGE_HOSTS = new Set([
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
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

function isAllowedOfficialItem(item: MediaArtItem): boolean {
  if (item.source !== 'Spotify' && item.source !== 'YouTube') return false;
  try {
    const parsed = new URL(item.url);
    return parsed.protocol === 'https:' && OFFICIAL_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function sanitizeResult(data: MediaArtResult): MediaArtResult {
  const artwork = (Array.isArray(data.artwork) ? data.artwork : []).filter(isAllowedOfficialItem);
  const images = (Array.isArray(data.images) ? data.images : []).filter(isAllowedOfficialItem);
  const gifs = (Array.isArray(data.gifs) ? data.gifs : []).filter(isAllowedOfficialItem);
  const sources = Array.from(new Set([...artwork, ...images, ...gifs].map((i) => i.source)));
  return { ...data, artwork, images, gifs, sources };
}

export function buildTrackArtCacheKey(track: Pick<TrackRecord, 'title' | 'artist'>): string {
  const cleanArtist = /^unknown(\s+artist)?$/i.test((track.artist || '').trim())
    ? ''
    : (track.artist || '').trim().toLowerCase();
  const cleanTitle = (track.title || '').trim().toLowerCase();
  return `${ART_CACHE_PREFIX}${cleanArtist}::${cleanTitle}`;
}

export function buildTrackCanvasKey(trackId: string): string {
  return `${CANVAS_META_PREFIX}${trackId}`;
}

interface CachedArtEnvelope {
  data: MediaArtResult;
  cachedAt: number;
}

export async function getCachedMediaArtForTrack(
  track: Pick<TrackRecord, 'title' | 'artist'>
): Promise<MediaArtResult | null> {
  const cacheKey = buildTrackArtCacheKey(track);
  const cached = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
  if (!cached?.data) return null;
  const clean = sanitizeResult(cached.data);
  if (clean.artwork.length + clean.images.length + clean.gifs.length === 0) return null;
  return { ...clean, fromCache: true, cachedAt: cached.cachedAt };
}

export async function fetchMediaArtForTrack(
  track: TrackRecord,
  options?: { forceRefresh?: boolean }
): Promise<MediaArtResult> {
  const cacheKey = buildTrackArtCacheKey(track);
  if (!options?.forceRefresh) {
    const cached = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
    if (
      cached?.data &&
      (Date.now() - cached.cachedAt < CACHE_TTL_MS ||
        (typeof navigator !== 'undefined' && !navigator.onLine))
    ) {
      const clean = sanitizeResult(cached.data);
      if (clean.artwork.length + clean.images.length + clean.gifs.length > 0) {
        return { ...clean, fromCache: true, cachedAt: cached.cachedAt };
      }
    }
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const stale = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
    if (stale?.data) {
      const clean = sanitizeResult(stale.data);
      if (clean.artwork.length + clean.images.length + clean.gifs.length > 0) {
        return { ...clean, fromCache: true, cachedAt: stale.cachedAt };
      }
    }
    return { artwork: [], images: [], gifs: [], sources: [], query: track.title || '' };
  }

  let result: MediaArtResult = {
    artwork: [],
    images: [],
    gifs: [],
    sources: [],
    query: track.title || '',
  };

  try {
    const res = await fetch('/api/media/art', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: track.title,
        artist: track.artist,
        album: track.album,
      }),
    });
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as MediaArtResult | null;
      if (data) {
        result = sanitizeResult(data);
      }
    }
  } catch {
    // Stay strictly official Spotify / YouTube only; no random third-party fallback
  }

  const totalCount = result.artwork.length + result.images.length + result.gifs.length;
  if (totalCount > 0) {
    const cachedAt = Date.now();
    await setCachedMetaJson<CachedArtEnvelope>(cacheKey, { data: result, cachedAt }).catch(() => {});
    return { ...result, fromCache: false, cachedAt };
  }

  const stale = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
  if (stale?.data) {
    const clean = sanitizeResult(stale.data);
    if (clean.artwork.length + clean.images.length + clean.gifs.length > 0) {
      return { ...clean, fromCache: true, cachedAt: stale.cachedAt };
    }
  }
  return result;
}

export async function getTrackCanvasMedia(trackId: string): Promise<TrackCanvasMedia | null> {
  if (!trackId) return null;
  const saved = await getCachedMetaJson<TrackCanvasMedia>(buildTrackCanvasKey(trackId)).catch(
    () => null
  );
  if (!saved) return null;
  // Discard previously auto-saved non-Spotify/non-YouTube internet visuals; keep user-uploaded custom media.
  if (saved.source === 'internet' && /^https?:/i.test(saved.src)) {
    try {
      const parsed = new URL(saved.src);
      if (!OFFICIAL_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
        await deleteMetaFlag(buildTrackCanvasKey(trackId)).catch(() => {});
        return null;
      }
    } catch {
      return null;
    }
  }
  return saved;
}

export async function saveTrackCanvasMedia(media: TrackCanvasMedia): Promise<void> {
  await setCachedMetaJson<TrackCanvasMedia>(buildTrackCanvasKey(media.trackId), media);
}

export async function clearTrackCanvasMedia(trackId: string): Promise<void> {
  if (!trackId) return;
  await deleteMetaFlag(buildTrackCanvasKey(trackId));
}

export const CANVAS_MEDIA_ACCEPT =
  'image/gif,image/png,image/jpeg,image/webp,video/mp4,video/webm,.gif,.png,.jpg,.jpeg,.webp,.mp4,.webm';
const MAX_CANVAS_FILE_BYTES = 12 * 1024 * 1024; // 12 MB offline canvas limit

export async function readCustomCanvasFile(
  trackId: string,
  file: File
): Promise<TrackCanvasMedia> {
  if (file.size > MAX_CANVAS_FILE_BYTES) {
    throw new Error('File is too large. Choose a GIF, image, or looping clip under 12 MB.');
  }
  const lowerName = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
  let kind: TrackCanvasMedia['kind'] = 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm)$/.test(lowerName)) {
    kind = 'video';
  } else if (mime === 'image/gif' || lowerName.endsWith('.gif')) {
    kind = 'gif';
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read file.'));
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });

  return {
    trackId,
    kind,
    src: dataUrl,
    label: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Canvas',
    source: 'custom',
    updatedAt: Date.now(),
  };
}

export async function resolveCoverArtworkUrl(url: string): Promise<{
  artworkUrl: string;
  artworkBytes?: number;
}> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return { artworkUrl: url };
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size > 3 * 1024 * 1024) {
      return { artworkUrl: url };
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('read fail'));
      reader.onerror = () => reject(new Error('read fail'));
      reader.readAsDataURL(blob);
    });
    return { artworkUrl: dataUrl, artworkBytes: blob.size };
  } catch {
    return { artworkUrl: url };
  }
}
