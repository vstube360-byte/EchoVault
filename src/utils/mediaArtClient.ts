import { deleteMetaFlag, getCachedMetaJson, setCachedMetaJson } from '../db/vaultDb';
import type { TrackRecord } from '../types/music';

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

const ART_CACHE_PREFIX = 'media_art_v1::';
const CANVAS_META_PREFIX = 'track_canvas_v1::';
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days offline cache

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
  return { ...cached.data, fromCache: true, cachedAt: cached.cachedAt };
}

async function fetchDirectItunesFallback(track: TrackRecord): Promise<MediaArtResult> {
  const artist = /^unknown(\s+artist)?$/i.test((track.artist || '').trim())
    ? ''
    : (track.artist || '').trim();
  const query = [artist, track.title].filter(Boolean).join(' ').trim();
  if (!query) {
    return { artwork: [], images: [], gifs: [], sources: [], query: '' };
  }

  try {
    const [songRes, videoRes] = await Promise.all([
      fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6`),
      fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=musicVideo&limit=3`).catch(
        () => null
      ),
    ]);

    const artwork: MediaArtItem[] = [];
    const gifs: MediaArtItem[] = [];

    if (songRes.ok) {
      const json = (await songRes.json()) as {
        results?: Array<{
          trackId?: number;
          collectionId?: number;
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          artworkUrl100?: string;
        }>;
      };
      const seen = new Set<string>();
      for (const r of json.results || []) {
        if (!r.artworkUrl100) continue;
        const hiRes = r.artworkUrl100.replace(/\/\d+x\d+bb(\.[a-z]+)$/i, '/1000x1000bb$1');
        if (seen.has(hiRes)) continue;
        seen.add(hiRes);
        const thumb = r.artworkUrl100.replace(/\/\d+x\d+bb(\.[a-z]+)$/i, '/400x400bb$1');
        artwork.push({
          id: `itunes_fb_${r.collectionId || r.trackId || artwork.length}`,
          url: hiRes,
          thumbUrl: thumb,
          title: [r.collectionName || r.trackName, r.artistName].filter(Boolean).join(' — ') || 'Artwork',
          source: 'iTunes',
          kind: 'artwork',
          width: 1000,
          height: 1000,
        });
      }
    }

    if (videoRes && videoRes.ok) {
      const vjson = (await videoRes.json()) as {
        results?: Array<{
          trackId?: number;
          trackName?: string;
          artistName?: string;
          artworkUrl100?: string;
          previewUrl?: string;
        }>;
      };
      const seenV = new Set<string>();
      for (const r of vjson.results || []) {
        if (!r.previewUrl || !r.artworkUrl100 || seenV.has(r.previewUrl)) continue;
        seenV.add(r.previewUrl);
        gifs.push({
          id: `itunes_mv_fb_${r.trackId || gifs.length}`,
          url: r.previewUrl,
          thumbUrl: r.artworkUrl100.replace(/\/\d+x\d+bb(\.[a-z]+)$/i, '/600x600bb$1'),
          title: [r.trackName, r.artistName].filter(Boolean).join(' — ') || 'Visual',
          source: 'iTunes',
          kind: 'video',
        });
      }
    }

    return {
      artwork,
      images: [],
      gifs,
      sources: artwork.length > 0 || gifs.length > 0 ? ['iTunes'] : [],
      query,
    };
  } catch {
    return { artwork: [], images: [], gifs: [], sources: [], query };
  }
}

export async function fetchMediaArtForTrack(
  track: TrackRecord,
  options?: { forceRefresh?: boolean }
): Promise<MediaArtResult> {
  const cacheKey = buildTrackArtCacheKey(track);
  if (!options?.forceRefresh) {
    const cached = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
    if (
      cached &&
      cached.data &&
      (Date.now() - cached.cachedAt < CACHE_TTL_MS || (typeof navigator !== 'undefined' && !navigator.onLine))
    ) {
      return { ...cached.data, fromCache: true, cachedAt: cached.cachedAt };
    }
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const stale = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
    if (stale?.data) {
      return { ...stale.data, fromCache: true, cachedAt: stale.cachedAt };
    }
    return { artwork: [], images: [], gifs: [], sources: [], query: track.title || '' };
  }

  let result: MediaArtResult | null = null;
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
      if (data && Array.isArray(data.artwork)) {
        result = data;
      }
    }
  } catch {
    // Fall back to direct CORS iTunes search
  }

  if (!result) {
    result = await fetchDirectItunesFallback(track);
  }

  const totalCount = result.artwork.length + result.images.length + result.gifs.length;
  if (totalCount > 0) {
    const cachedAt = Date.now();
    await setCachedMetaJson<CachedArtEnvelope>(cacheKey, { data: result, cachedAt }).catch(() => {});
    return { ...result, fromCache: false, cachedAt };
  }

  const stale = await getCachedMetaJson<CachedArtEnvelope>(cacheKey).catch(() => null);
  if (stale?.data) {
    return { ...stale.data, fromCache: true, cachedAt: stale.cachedAt };
  }
  return result;
}

export async function getTrackCanvasMedia(trackId: string): Promise<TrackCanvasMedia | null> {
  if (!trackId) return null;
  return getCachedMetaJson<TrackCanvasMedia>(buildTrackCanvasKey(trackId)).catch(() => null);
}

export async function saveTrackCanvasMedia(media: TrackCanvasMedia): Promise<void> {
  await setCachedMetaJson<TrackCanvasMedia>(buildTrackCanvasKey(media.trackId), media);
}

export async function clearTrackCanvasMedia(trackId: string): Promise<void> {
  if (!trackId) return;
  await deleteMetaFlag(buildTrackCanvasKey(trackId));
}

export const CANVAS_MEDIA_ACCEPT = 'image/gif,image/png,image/jpeg,image/webp,video/mp4,video/webm,.gif,.png,.jpg,.jpeg,.webp,.mp4,.webm';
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
