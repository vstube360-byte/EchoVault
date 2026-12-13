import { TrackRecord } from '../types/music';

let activeMediaArtworkObjectUrl: string | null = null;

function revokeActiveArtworkObjectUrl() {
  if (activeMediaArtworkObjectUrl) {
    URL.revokeObjectURL(activeMediaArtworkObjectUrl);
    activeMediaArtworkObjectUrl = null;
  }
}

function dataUrlToBlobWithMime(dataUrl: string): { blob: Blob; mime: string } | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;

  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime =
    mimeMatch?.[1] && mimeMatch[1].startsWith('image/') ? mimeMatch[1] : 'image/jpeg';

  try {
    if (/;base64/i.test(header)) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { blob: new Blob([bytes], { type: mime }), mime };
    }
    const decoded = decodeURIComponent(body);
    return { blob: new Blob([decoded], { type: mime }), mime };
  } catch {
    return null;
  }
}

function getFallbackArtwork(): MediaImage[] {
  if (typeof window === 'undefined') return [];
  const origin = window.location.origin;
  return [
    { src: `${origin}/pwa-192x192.png`, sizes: '192x192', type: 'image/png' },
    { src: `${origin}/pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
  ];
}

function buildMediaArtwork(artworkUrl?: string): MediaImage[] {
  revokeActiveArtworkObjectUrl();

  if (!artworkUrl) {
    return getFallbackArtwork();
  }

  // iOS/iPadOS WebKit handles Blob Object URLs much more reliably than large data: URIs
  if (artworkUrl.startsWith('data:')) {
    const parsed = dataUrlToBlobWithMime(artworkUrl);
    if (parsed) {
      const objectUrl = URL.createObjectURL(parsed.blob);
      activeMediaArtworkObjectUrl = objectUrl;
      return [{ src: objectUrl, sizes: '512x512', type: parsed.mime }];
    }
    return getFallbackArtwork();
  }

  const absoluteSrc =
    artworkUrl.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${artworkUrl}`
      : artworkUrl;
  const lower = absoluteSrc.toLowerCase();
  const inferredType = lower.includes('.png')
    ? 'image/png'
    : lower.includes('.webp')
      ? 'image/webp'
      : 'image/jpeg';

  return [{ src: absoluteSrc, sizes: '512x512', type: inferredType }];
}

/**
 * Updates MediaMetadata (title, artist, album, cover artwork) for iPadOS/iOS Lock Screen
 * and Notification Center Now Playing widgets.
 */
export function updateMediaSessionMetadata(track: TrackRecord | null): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  if (!track) {
    revokeActiveArtworkObjectUrl();
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    return;
  }

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Untitled Track',
      artist: track.artist || 'Unknown Artist',
      album: track.album || 'EchoVault',
      artwork: buildMediaArtwork(track.artworkUrl),
    });
  } catch (err) {
    console.warn('MediaSession metadata update failed:', err);
  }
}

export function setMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = state;
  } catch {
    // Ignore unsupported browsers
  }
}

/**
 * Syncs duration, playbackRate, and clamped position so Notification Center / Lock Screen
 * scrubbers stay accurate without throwing on unsupported or loading states.
 */
export function syncMediaSessionPositionState(
  duration: number,
  position: number,
  playbackRate = 1
): void {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return;
  }
  if (!Number.isFinite(duration) || duration <= 0) return;

  const safePosition = Number.isFinite(position)
    ? Math.max(0, Math.min(position, duration))
    : 0;
  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;

  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: safeRate,
      position: safePosition,
    });
  } catch {
    // Some WebKit builds throw briefly while metadata/duration is still settling
  }
}

export function cleanupMediaSessionArtwork(): void {
  revokeActiveArtworkObjectUrl();
}

/**
 * Configures the Web Audio Session API (iPadOS / iOS 16.4+ Safari & Standalone PWAs)
 * to 'playback' so audio continues uninterrupted when the app is minimized, switched away,
 * screen-locked, or when the hardware ringer switch is muted.
 */
export function ensurePlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as Navigator & {
      audioSession?: { type?: string };
    };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Ignore on browsers without navigator.audioSession support
  }
}

