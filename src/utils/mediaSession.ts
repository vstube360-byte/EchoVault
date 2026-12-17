import { LyricRecord, TrackRecord } from '../types/music';
import { DynamicArtworkPalette } from './themes';

const MEDIA_SESSION_LYRICS_STORAGE_KEY = 'echovault_media_session_lyrics_v1';
const DEFAULT_LYRIC_LEAD_SEC = 0.28;
const CANVAS_SIZE = 512;

let activeMediaArtworkObjectUrl: string | null = null;
const pendingRevokeTimers = new Map<string, number>();

let lyricRenderSeq = 0;
let lastLyricRenderKey: string | null = null;

// Cached blurred background canvas per track/artwork/palette
let bgCacheKey: string | null = null;
let bgCacheVersion = 0;
let bgCacheCanvas: HTMLCanvasElement | null = null;
let bgImageLoadingKey: string | null = null;

export function getShowLyricsInMediaPlayer(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const saved = localStorage.getItem(MEDIA_SESSION_LYRICS_STORAGE_KEY);
    return saved === null ? true : saved !== 'false';
  } catch {
    return true;
  }
}

export function saveShowLyricsInMediaPlayer(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MEDIA_SESSION_LYRICS_STORAGE_KEY, String(enabled));
    }
  } catch {
    // Ignore private browsing storage restrictions
  }
}

function scheduleRevokeObjectUrl(url: string | null, delayMs = 4000): void {
  if (!url) return;
  if (pendingRevokeTimers.has(url)) return;
  if (typeof window === 'undefined') {
    URL.revokeObjectURL(url);
    return;
  }
  const timerId = window.setTimeout(() => {
    pendingRevokeTimers.delete(url);
    URL.revokeObjectURL(url);
  }, delayMs);
  pendingRevokeTimers.set(url, timerId);
}

function revokeActiveArtworkObjectUrl(immediate = false): void {
  if (!activeMediaArtworkObjectUrl) return;
  const old = activeMediaArtworkObjectUrl;
  activeMediaArtworkObjectUrl = null;
  if (immediate) {
    const existingTimer = pendingRevokeTimers.get(old);
    if (existingTimer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(existingTimer);
      pendingRevokeTimers.delete(old);
    }
    URL.revokeObjectURL(old);
  } else {
    scheduleRevokeObjectUrl(old, 4000);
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
  revokeActiveArtworkObjectUrl(false);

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

  lyricRenderSeq++;
  lastLyricRenderKey = null;

  if (!track) {
    revokeActiveArtworkObjectUrl(true);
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

function isSafeCanvasImageSrc(src: string): boolean {
  if (src.startsWith('data:image/') || src.startsWith('blob:')) return true;
  if (src.startsWith('/') && !src.startsWith('//')) return true;
  try {
    const parsed = new URL(src);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function paintGradientBackdrop(
  ctx: CanvasRenderingContext2D,
  track: TrackRecord,
  palette?: DynamicArtworkPalette | null,
  loadedImg?: HTMLImageElement | null
): void {
  const baseBg = palette?.artDeep || track.dominantColor || '#0E0F16';
  const primary = palette?.artPrimary || palette?.accent || '#E8A44C';
  const secondary = palette?.artSecondary || '#7B5CD6';

  ctx.fillStyle = baseBg;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // Two-step downscale/upscale creates creamy GPU-friendly blur across every iPadOS WebKit version
  if (loadedImg && loadedImg.naturalWidth > 0 && loadedImg.naturalHeight > 0) {
    try {
      const tiny = document.createElement('canvas');
      tiny.width = 16;
      tiny.height = 16;
      const tinyCtx = tiny.getContext('2d');
      const mid = document.createElement('canvas');
      mid.width = 56;
      mid.height = 56;
      const midCtx = mid.getContext('2d');

      if (tinyCtx && midCtx) {
        tinyCtx.imageSmoothingEnabled = true;
        tinyCtx.imageSmoothingQuality = 'high';
        tinyCtx.drawImage(loadedImg, 0, 0, 16, 16);

        midCtx.imageSmoothingEnabled = true;
        midCtx.imageSmoothingQuality = 'high';
        midCtx.drawImage(tiny, 0, 0, 56, 56);

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = 0.88;
        ctx.drawImage(mid, -28, -28, CANVAS_SIZE + 56, CANVAS_SIZE + 56);
        ctx.restore();
      }
    } catch {
      // Ignore tainted-image draws gracefully and fall back to palette washes
    }
  }

  const g1 = ctx.createRadialGradient(
    CANVAS_SIZE * 0.2,
    CANVAS_SIZE * 0.18,
    24,
    CANVAS_SIZE * 0.2,
    CANVAS_SIZE * 0.18,
    CANVAS_SIZE * 0.78
  );
  g1.addColorStop(0, `${primary}55`);
  g1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  const g2 = ctx.createRadialGradient(
    CANVAS_SIZE * 0.84,
    CANVAS_SIZE * 0.84,
    20,
    CANVAS_SIZE * 0.84,
    CANVAS_SIZE * 0.84,
    CANVAS_SIZE * 0.72
  );
  g2.addColorStop(0, `${secondary}4D`);
  g2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  // Dark contrast scrim ensuring >7:1 lyric legibility at both Lock Screen & thumbnail scales
  const scrim = ctx.createLinearGradient(0, 0, 0, CANVAS_SIZE);
  scrim.addColorStop(0, 'rgba(7, 8, 13, 0.62)');
  scrim.addColorStop(0.5, 'rgba(7, 8, 13, 0.50)');
  scrim.addColorStop(1, 'rgba(7, 8, 13, 0.72)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
}

function ensureBackdropCanvas(
  track: TrackRecord,
  palette: DynamicArtworkPalette | null | undefined,
  onImageReady: () => void
): { canvas: HTMLCanvasElement; version: number } {
  const desiredKey = [
    track.id,
    track.artworkUrl ?? '',
    palette?.artDeep ?? '',
    palette?.artPrimary ?? '',
    palette?.artSecondary ?? '',
    track.dominantColor ?? '',
  ].join('|');

  if (bgCacheCanvas && bgCacheKey === desiredKey) {
    return { canvas: bgCacheCanvas, version: bgCacheVersion };
  }

  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    paintGradientBackdrop(ctx, track, palette, null);
  }

  bgCacheCanvas = canvas;
  bgCacheKey = desiredKey;
  bgCacheVersion++;

  const artUrl = track.artworkUrl;
  if (artUrl && isSafeCanvasImageSrc(artUrl) && bgImageLoadingKey !== desiredKey) {
    bgImageLoadingKey = desiredKey;
    const img = new Image();
    if (!artUrl.startsWith('data:') && !artUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (bgCacheKey !== desiredKey) return;
      const targetCtx = canvas.getContext('2d');
      if (targetCtx) {
        paintGradientBackdrop(targetCtx, track, palette, img);
        bgCacheVersion++;
        onImageReady();
      }
    };
    img.onerror = () => {
      // Keep gradient fallback silently
    };
    img.src = artUrl;
  }

  return { canvas, version: bgCacheVersion };
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): { lines: string[]; truncated: boolean } {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { lines: [], truncated: false };

  const hasSpaces = /\s/.test(clean);
  const tokens = hasSpaces ? clean.split(' ') : Array.from(clean);
  const sep = hasSpaces ? ' ' : '';

  const result: string[] = [];
  let current = '';
  let truncated = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const candidate = current ? `${current}${sep}${token}` : token;

    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      result.push(current);
      if (result.length >= maxLines) {
        truncated = true;
        break;
      }
      current = token;
    } else {
      // Single ultra-long token: character wrap
      let partial = '';
      for (const ch of Array.from(token)) {
        if (ctx.measureText(partial + ch).width <= maxWidth) {
          partial += ch;
        } else {
          if (partial) result.push(partial);
          if (result.length >= maxLines) {
            truncated = true;
            break;
          }
          partial = ch;
        }
      }
      current = truncated ? '' : partial;
      if (truncated) break;
    }
  }

  if (!truncated && current) {
    if (result.length < maxLines) {
      result.push(current);
    } else {
      truncated = true;
    }
  }

  if (truncated && result.length > 0) {
    let last = result[result.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    result[result.length - 1] = `${last}…`;
  }

  return { lines: result, truncated };
}

function fitActiveLyricLayout(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): { fontSize: number; lineHeight: number; lines: string[] } {
  const fontCandidates = [42, 37, 33, 29];
  for (const fontSize of fontCandidates) {
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif`;
    const wrapped = wrapTextToLines(ctx, text, maxWidth, 4);
    if (!wrapped.truncated && wrapped.lines.length <= (fontSize >= 37 ? 3 : 4)) {
      return {
        fontSize,
        lineHeight: Math.round(fontSize * 1.24),
        lines: wrapped.lines,
      };
    }
  }

  const fallbackSize = 28;
  ctx.font = `700 ${fallbackSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif`;
  const wrapped = wrapTextToLines(ctx, text, maxWidth, 4);
  return {
    fontSize: fallbackSize,
    lineHeight: Math.round(fallbackSize * 1.22),
    lines: wrapped.lines,
  };
}

interface ResolvedDisplayState {
  stateKey: string;
  prevText: string;
  activeText: string;
  activeBgText?: string;
  nextText: string;
  isBreak: boolean;
  progressRatio: number;
}

function formatLineForCard(line: LyricRecord['lines'][number]): string {
  if (!line.backgroundText) return line.text;
  return `${line.text} (${line.backgroundText})`;
}

function resolveLyricDisplayState(
  track: TrackRecord,
  lyric: LyricRecord,
  currentTime: number
): ResolvedDisplayState | null {
  if (!lyric.lines || lyric.lines.length === 0) return null;

  const lines = lyric.lines;

  if (lyric.syncMode === 'plain') {
    const dur = Math.max(track.duration || 180, 1);
    const ratio = Math.min(0.999, Math.max(0, currentTime / dur));
    const idx = Math.min(lines.length - 1, Math.floor(ratio * lines.length));
    return {
      stateKey: `plain:${idx}`,
      prevText: idx > 0 ? formatLineForCard(lines[idx - 1]) : '',
      activeText: lines[idx].text,
      activeBgText: lines[idx].backgroundText,
      nextText: idx < lines.length - 1 ? formatLineForCard(lines[idx + 1]) : '',
      isBreak: false,
      progressRatio: (idx + 1) / lines.length,
    };
  }

  const effectiveTime = currentTime + DEFAULT_LYRIC_LEAD_SEC - lyric.offsetMs / 1000;
  let activeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startTime >= 0 && effectiveTime >= lines[i].startTime) {
      activeIdx = i;
    }
  }

  const firstStart = lines[0].startTime;
  if (activeIdx === -1) {
    if (firstStart > 1.2 && effectiveTime < firstStart) {
      return {
        stateKey: 'intro',
        prevText: '',
        activeText: '♪  •  •  •',
        nextText: formatLineForCard(lines[0]),
        isBreak: true,
        progressRatio: 0.04,
      };
    }
    return {
      stateKey: 'line:0',
      prevText: '',
      activeText: lines[0].text,
      activeBgText: lines[0].backgroundText,
      nextText: lines.length > 1 ? formatLineForCard(lines[1]) : '',
      isBreak: false,
      progressRatio: 1 / lines.length,
    };
  }

  if (activeIdx < lines.length - 1) {
    const cur = lines[activeIdx];
    const next = lines[activeIdx + 1];
    const gap = next.startTime - cur.endTime;
    if (gap >= 2.2 && effectiveTime > cur.endTime + 0.15 && effectiveTime < next.startTime) {
      return {
        stateKey: `gap:${activeIdx}`,
        prevText: formatLineForCard(cur),
        activeText: '♪  •  •  •',
        nextText: formatLineForCard(next),
        isBreak: true,
        progressRatio: (activeIdx + 1) / lines.length,
      };
    }
  }

  return {
    stateKey: `line:${activeIdx}`,
    prevText: activeIdx > 0 ? formatLineForCard(lines[activeIdx - 1]) : '',
    activeText: lines[activeIdx].text,
    activeBgText: lines[activeIdx].backgroundText,
    nextText: activeIdx < lines.length - 1 ? formatLineForCard(lines[activeIdx + 1]) : '',
    isBreak: false,
    progressRatio: (activeIdx + 1) / lines.length,
  };
}

function drawLyricArtworkFrame(
  backdrop: HTMLCanvasElement,
  track: TrackRecord,
  display: ResolvedDisplayState,
  palette?: DynamicArtworkPalette | null
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(backdrop, 0, 0);

  const marginX = 36;
  const maxWidth = CANVAS_SIZE - marginX * 2;
  const accentColor = palette?.accent || '#E8A44C';

  // Subtle top song caption
  ctx.save();
  ctx.font = '600 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const headerLabel = (track.title || 'EchoVault Lyrics').trim();
  const headerWrap = wrapTextToLines(ctx, headerLabel, maxWidth - 28, 1);
  ctx.fillText(headerWrap.lines[0] || 'Lyrics', CANVAS_SIZE / 2, 38);
  ctx.restore();

  // Compute wrapped text blocks so entire stack is balanced vertically around center
  const activeLayout = fitActiveLyricLayout(ctx, display.activeText, maxWidth);

  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
  const activeBgLines = display.activeBgText
    ? wrapTextToLines(ctx, display.activeBgText, maxWidth, 2).lines
    : [];
  const prevLines = display.prevText
    ? wrapTextToLines(ctx, display.prevText, maxWidth, 2).lines
    : [];
  const nextLines = display.nextText
    ? wrapTextToLines(ctx, display.nextText, maxWidth, 2).lines
    : [];

  const secondaryLineHeight = 29;
  const activeBgLineHeight = 28;
  const blockGap = 24;
  const prevHeight = prevLines.length > 0 ? prevLines.length * secondaryLineHeight + blockGap : 0;
  const activeBgGap = activeBgLines.length > 0 ? 8 : 0;
  const activeHeight =
    activeLayout.lines.length * activeLayout.lineHeight +
    activeBgGap +
    activeBgLines.length * activeBgLineHeight;
  const nextHeight = nextLines.length > 0 ? blockGap + nextLines.length * secondaryLineHeight : 0;

  const totalHeight = prevHeight + activeHeight + nextHeight;
  let y = Math.max(72, Math.round((CANVAS_SIZE - totalHeight) / 2));

  // Previous line (dimmed)
  if (prevLines.length > 0) {
    ctx.save();
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const line of prevLines) {
      ctx.fillText(line, CANVAS_SIZE / 2, y);
      y += secondaryLineHeight;
    }
    ctx.restore();
    y += blockGap;
  }

  // Active lyric line (crisp high-contrast center focal point)
  ctx.save();
  ctx.font = `700 ${activeLayout.fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif`;
  ctx.fillStyle = display.isBreak ? accentColor : '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 3;
  for (const line of activeLayout.lines) {
    ctx.fillText(line, CANVAS_SIZE / 2, y);
    y += activeLayout.lineHeight;
  }
  ctx.restore();

  // Active background vocal (smaller & slightly dimmed directly underneath main vocal)
  if (activeBgLines.length > 0) {
    y += activeBgGap;
    ctx.save();
    ctx.font = '500 21px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const line of activeBgLines) {
      ctx.fillText(line, CANVAS_SIZE / 2, y);
      y += activeBgLineHeight;
    }
    ctx.restore();
  }

  // Next line (dimmed preview)
  if (nextLines.length > 0) {
    y += blockGap;
    ctx.save();
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const line of nextLines) {
      ctx.fillText(line, CANVAS_SIZE / 2, y);
      y += secondaryLineHeight;
    }
    ctx.restore();
  }

  // Subtle bottom lyric progress hairline
  const barWidth = CANVAS_SIZE - 88;
  const barX = 44;
  const barY = CANVAS_SIZE - 28;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(barX, barY, barWidth, 3);
  ctx.fillStyle = accentColor;
  ctx.fillRect(barX, barY, Math.max(12, Math.round(barWidth * display.progressRatio)), 3);

  return canvas;
}

function canvasToBlobAsync(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.88);
    } catch {
      resolve(null);
    }
  });
}

let latestSyncParams: {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  currentTime: number;
  enabled: boolean;
  palette?: DynamicArtworkPalette | null;
} | null = null;

/**
 * Renders live synchronized lyrics dynamically into the MediaMetadata artwork slot
 * shown on iPadOS Notification Center, Control Center, and Lock Screen.
 * Falls back cleanly to standard album artwork when disabled or no lyrics exist.
 */
export function syncMediaSessionLyricArtwork(options: {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  currentTime: number;
  enabled: boolean;
  palette?: DynamicArtworkPalette | null;
}): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  if (typeof document === 'undefined') return;

  latestSyncParams = options;
  const { track, lyric, currentTime, enabled, palette } = options;

  if (!track) {
    if (lastLyricRenderKey !== null) {
      updateMediaSessionMetadata(null);
    }
    return;
  }

  if (!enabled || !lyric || lyric.lines.length === 0) {
    if (lastLyricRenderKey !== null) {
      updateMediaSessionMetadata(track);
    }
    return;
  }

  const display = resolveLyricDisplayState(track, lyric, currentTime);
  if (!display) {
    if (lastLyricRenderKey !== null) {
      updateMediaSessionMetadata(track);
    }
    return;
  }

  const triggerBgRefresh = () => {
    if (latestSyncParams && latestSyncParams.enabled && latestSyncParams.track?.id === track.id) {
      syncMediaSessionLyricArtwork(latestSyncParams);
    }
  };

  const backdrop = ensureBackdropCanvas(track, palette, triggerBgRefresh);

  const renderKey = [
    track.id,
    track.title,
    track.artist,
    lyric.updatedAt,
    lyric.offsetMs,
    display.stateKey,
    backdrop.version,
    palette?.accent ?? '',
  ].join('|');

  if (renderKey === lastLyricRenderKey) {
    return;
  }

  lastLyricRenderKey = renderKey;
  const seq = ++lyricRenderSeq;

  const frameCanvas = drawLyricArtworkFrame(backdrop.canvas, track, display, palette);

  void canvasToBlobAsync(frameCanvas).then((blob) => {
    if (seq !== lyricRenderSeq) return;
    if (!blob) return;

    const objectUrl = URL.createObjectURL(blob);
    const prevUrl = activeMediaArtworkObjectUrl;
    activeMediaArtworkObjectUrl = objectUrl;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'Untitled Track',
        artist: track.artist || 'Unknown Artist',
        album: track.album || 'EchoVault',
        artwork: [{ src: objectUrl, sizes: `${CANVAS_SIZE}x${CANVAS_SIZE}`, type: 'image/jpeg' }],
      });
    } catch {
      URL.revokeObjectURL(objectUrl);
      activeMediaArtworkObjectUrl = prevUrl;
      return;
    }

    if (prevUrl && prevUrl !== objectUrl) {
      scheduleRevokeObjectUrl(prevUrl, 4000);
    }
  });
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
  lyricRenderSeq++;
  lastLyricRenderKey = null;
  revokeActiveArtworkObjectUrl(true);
  for (const [url, timerId] of pendingRevokeTimers.entries()) {
    if (typeof window !== 'undefined') window.clearTimeout(timerId);
    URL.revokeObjectURL(url);
  }
  pendingRevokeTimers.clear();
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
