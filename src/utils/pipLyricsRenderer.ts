import { LyricLine, LyricRecord, LyricWord, TrackRecord } from '../types/music';
import { formatTime } from './audioMetadata';
import {
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  groupWordsIntoClusters,
  LineRomanizationMaps,
  resolveActiveLyricState,
} from '../components/AnimatedLyricText';
import { ensureStructuredLyricRecord } from './lyricsParser';
import { DynamicArtworkPalette } from './themes';
import { LYRIC_VISUAL_SPEC, lyricInkRgba } from './lyrics/lyricVisualSpec';

export const PIP_CANVAS_WIDTH = 960;
export const PIP_CANVAS_HEIGHT = 540;

const FONT_FAMILY = LYRIC_VISUAL_SPEC.fontDisplay;
const ROMAN_FAMILY = LYRIC_VISUAL_SPEC.fontRoman;
const MONO_FAMILY = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

interface PreparedTrackAssets {
  key: string;
  backdropCanvas: HTMLCanvasElement;
  artworkImage: HTMLImageElement | null;
  artworkLoaded: boolean;
  accentHex: string;
  glowRgba: string;
}

interface PreparedLyricData {
  lyricRef: LyricRecord | null;
  structured: LyricRecord | null;
  romanizationMaps: LineRomanizationMaps;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return { r: isNaN(r) ? 232 : r, g: isNaN(g) ? 164 : g, b: isNaN(b) ? 76 : b };
  }
  const num = parseInt(clean, 16);
  if (isNaN(num)) return { r: 232, g: 164, b: 76 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function paintBackdropCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement | null,
  dominantColor: string,
  accentHex: string
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Base deep dark fill
  ctx.fillStyle = '#090A0D';
  ctx.fillRect(0, 0, W, H);

  const domRgb = hexToRgb(dominantColor || '#4B3A2A');
  const accRgb = hexToRgb(accentHex || dominantColor || '#E8A44C');

  if (img && img.complete && img.naturalWidth > 0) {
    // Fast pre-blurred low-res offscreen draw (butter-smooth even on iOS Safari without slow ctx.filter blur)
    const tiny = document.createElement('canvas');
    tiny.width = 48;
    tiny.height = 27;
    const tctx = tiny.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      drawCoverImage(tctx, img, 0, 0, tiny.width, tiny.height);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalAlpha = 0.78;
      ctx.drawImage(tiny, -32, -32, W + 64, H + 64);
      ctx.restore();
    } else {
      drawCoverImage(ctx, img, 0, 0, W, H);
    }
  } else {
    // Ambient radial gradient when song has no cover art
    const g1 = ctx.createRadialGradient(W * 0.2, H * 0.22, 10, W * 0.2, H * 0.22, W * 0.72);
    g1.addColorStop(0, `rgba(${accRgb.r}, ${accRgb.g}, ${accRgb.b}, 0.58)`);
    g1.addColorStop(1, 'rgba(9, 10, 13, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(W * 0.82, H * 0.8, 10, W * 0.82, H * 0.8, W * 0.65);
    g2.addColorStop(0, `rgba(${domRgb.r}, ${domRgb.g}, ${domRgb.b}, 0.45)`);
    g2.addColorStop(1, 'rgba(9, 10, 13, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);
  }

  // Smooth cinematic scrim for effortless readability
  const scrim = ctx.createLinearGradient(0, 0, 0, H);
  scrim.addColorStop(0, 'rgba(8, 9, 13, 0.56)');
  scrim.addColorStop(0.35, 'rgba(8, 9, 13, 0.34)');
  scrim.addColorStop(0.75, 'rgba(8, 9, 13, 0.46)');
  scrim.addColorStop(1, 'rgba(6, 7, 10, 0.76)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, H);
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1).trimEnd();
  }
  return `${out}…`;
}

interface PositionedToken {
  word: LyricWord;
  x: number;
  width: number;
  progress: number;
  isCurrent: boolean;
  isPast: boolean;
}

interface MeasuredLineRow {
  tokens: PositionedToken[];
  totalWidth: number;
}

function layoutWordClustersToLines(
  ctx: CanvasRenderingContext2D,
  words: LyricWord[],
  maxWidth: number,
  effectiveTime: number,
  trackActive: boolean,
  maxLines: number
): { rows: MeasuredLineRow[]; overflows: boolean } {
  const clusters = groupWordsIntoClusters(words);
  const spaceW = ctx.measureText(' ').width * 1.05;

  const measuredClusters = clusters.map((cluster) => {
    const items = cluster.map((w) => {
      const width = ctx.measureText(w.text).width;
      const wordDur = Math.max(0.06, w.endTime - w.startTime);
      const progress =
        effectiveTime <= w.startTime
          ? 0
          : effectiveTime >= w.endTime
            ? 1
            : (effectiveTime - w.startTime) / wordDur;
      const isCurrent = trackActive && progress > 0 && progress < 1;
      const isPast = trackActive && progress >= 1;
      return { word: w, width, progress, isCurrent, isPast };
    });
    const clusterWidth = items.reduce((sum, it) => sum + it.width, 0);
    return { items, width: clusterWidth };
  });

  const rawRows: Array<Array<{ items: typeof measuredClusters[number]['items']; width: number }>> =
    [];
  let curRow: typeof rawRows[number] = [];
  let curWidth = 0;

  for (const mc of measuredClusters) {
    const addW = curRow.length === 0 ? mc.width : spaceW + mc.width;
    if (curRow.length > 0 && curWidth + addW > maxWidth) {
      rawRows.push(curRow);
      curRow = [mc];
      curWidth = mc.width;
    } else {
      curRow.push(mc);
      curWidth += addW;
    }
  }
  if (curRow.length > 0) {
    rawRows.push(curRow);
  }

  const overflows = rawRows.length > maxLines;
  const visibleRows = rawRows.slice(0, maxLines);

  const rows: MeasuredLineRow[] = visibleRows.map((row) => {
    const totalW =
      row.reduce((sum, c) => sum + c.width, 0) + Math.max(0, row.length - 1) * spaceW;
    let cursorX = 0;
    const tokens: PositionedToken[] = [];
    for (let i = 0; i < row.length; i++) {
      const c = row[i];
      for (const it of c.items) {
        tokens.push({
          word: it.word,
          x: cursorX,
          width: it.width,
          progress: it.progress,
          isCurrent: it.isCurrent,
          isPast: it.isPast,
        });
        cursorX += it.width;
      }
      if (i < row.length - 1) {
        cursorX += spaceW;
      }
    }
    return { tokens, totalWidth: totalW };
  });

  return { rows, overflows };
}

function drawAnimatedWordRows(
  ctx: CanvasRenderingContext2D,
  rows: MeasuredLineRow[],
  anchorX: number,
  startY: number,
  lineHeight: number,
  fontSize: number,
  options: {
    trackActive: boolean;
    isPrimaryMain: boolean;
    glowRgba: string;
    dimColor: string;
    pastColor: string;
    litColor: string;
  }
) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowStartX = anchorX;
    const baseY = startY + r * lineHeight + lineHeight / 2;

    for (const tok of row.tokens) {
      const tx = rowStartX + tok.x;

      if (!options.trackActive) {
        ctx.fillStyle = options.dimColor;
        ctx.fillText(tok.word.text, tx, baseY);
        continue;
      }

      if (tok.isPast) {
        ctx.fillStyle = options.pastColor;
        ctx.fillText(tok.word.text, tx, baseY);
      } else if (tok.isCurrent) {
        const arc = Math.sin(Math.max(0, Math.min(1, tok.progress)) * Math.PI);
        const liftY = (options.isPrimaryMain ? -3 : -1.5) * arc;
        const gradStart = tx;
        const gradEnd = Math.max(tx + 2, tx + tok.width);
        const litStop = Math.min(1, Math.max(0.28, tok.progress + 0.16));
        const dimStop = Math.min(1, litStop + 0.22);

        const grad = ctx.createLinearGradient(gradStart, baseY, gradEnd, baseY);
        grad.addColorStop(0, options.litColor);
        grad.addColorStop(litStop, options.litColor);
        grad.addColorStop(dimStop, options.dimColor);
        grad.addColorStop(1, options.dimColor);

        ctx.save();
        ctx.shadowColor = options.glowRgba;
        ctx.shadowBlur = options.isPrimaryMain ? Math.round(fontSize * 0.28) : 8;
        ctx.fillStyle = grad;
        ctx.fillText(tok.word.text, tx, baseY + liftY);
        ctx.restore();
      } else {
        ctx.fillStyle = options.dimColor;
        ctx.fillText(tok.word.text, tx, baseY);
      }
    }
  }
}

function wrapPlainText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) lines.length = maxLines;
  if (lines.length > 0 && ctx.measureText(lines[lines.length - 1]).width > maxWidth) {
    lines[lines.length - 1] = truncateText(ctx, lines[lines.length - 1], maxWidth);
  }
  return lines;
}

export interface PipRenderState {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  palette: DynamicArtworkPalette | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  showRomanization: boolean;
  nowMs: number;
}

export class PipLyricsCanvasRenderer {
  private assets: PreparedTrackAssets | null = null;
  private lyricData: PreparedLyricData = {
    lyricRef: null,
    structured: null,
    romanizationMaps: {
      hasOtherLanguageLyrics: false,
      romanizedWordsMap: {},
      bgRomanizedWordsMap: {},
    },
  };
  private onAssetLoaded?: () => void;
  private scrollPos = 0;
  private scrollInitialized = false;
  private scrollTrackKey = '';
  private lastRenderNowMs = 0;

  constructor(onAssetLoaded?: () => void) {
    this.onAssetLoaded = onAssetLoaded;
  }

  private ensureAssets(track: TrackRecord, palette: DynamicArtworkPalette | null): PreparedTrackAssets {
    const accentHex = palette?.accent || track.dominantColor || '#E8A44C';
    const key = `${track.id}|${track.artworkUrl || ''}|${track.dominantColor || ''}|${accentHex}`;
    if (this.assets && this.assets.key === key) {
      return this.assets;
    }

    const backdropCanvas = document.createElement('canvas');
    backdropCanvas.width = PIP_CANVAS_WIDTH;
    backdropCanvas.height = PIP_CANVAS_HEIGHT;

    const accRgb = hexToRgb(accentHex);
    const prepared: PreparedTrackAssets = {
      key,
      backdropCanvas,
      artworkImage: null,
      artworkLoaded: false,
      accentHex,
      glowRgba: `rgba(${Math.min(255, accRgb.r + 55)}, ${Math.min(255, accRgb.g + 55)}, ${Math.min(255, accRgb.b + 55)}, 0.72)`,
    };

    paintBackdropCanvas(backdropCanvas, null, track.dominantColor || '#4B3A2A', accentHex);
    this.assets = prepared;

    if (track.artworkUrl) {
      const img = new Image();
      if (/^https?:/i.test(track.artworkUrl)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (this.assets?.key !== key) return;
        prepared.artworkImage = img;
        prepared.artworkLoaded = true;
        paintBackdropCanvas(backdropCanvas, img, track.dominantColor || '#4B3A2A', accentHex);
        this.onAssetLoaded?.();
      };
      img.src = track.artworkUrl;
    }

    return prepared;
  }

  private ensureLyricData(lyric: LyricRecord | null): PreparedLyricData {
    if (this.lyricData.lyricRef === lyric) {
      return this.lyricData;
    }
    const structured = lyric ? ensureStructuredLyricRecord(lyric) : null;
    const romanizationMaps = buildLineRomanizationMaps(structured);
    this.lyricData = {
      lyricRef: lyric,
      structured,
      romanizationMaps,
    };
    return this.lyricData;
  }

  public render(ctx: CanvasRenderingContext2D, state: PipRenderState): void {
    const W = PIP_CANVAS_WIDTH;
    const H = PIP_CANVAS_HEIGHT;

    if (!state.track) {
      ctx.fillStyle = '#090A0D';
      ctx.fillRect(0, 0, W, H);
      ctx.font = `600 30px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(242, 239, 234, 0.72)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Select a song to start Picture-in-Picture', W / 2, H / 2);
      this.scrollInitialized = false;
      return;
    }

    const assets = this.ensureAssets(state.track, state.palette);
    const { structured, romanizationMaps } = this.ensureLyricData(state.lyric);

    // 1. Full-bleed blurred artwork backdrop
    ctx.drawImage(assets.backdropCanvas, 0, 0, W, H);

    const hasLyrics = Boolean(structured && structured.lines.length > 0);
    const marginX = 54;
    const maxTextW = W - marginX * 2;

    if (!hasLyrics) {
      this.drawArtworkOnlyHero(ctx, state, assets);
    } else {
      this.drawHeader(ctx, state, assets, marginX, W);
      this.drawLyricsStage(ctx, state, assets, structured!, romanizationMaps, maxTextW, W, H);
    }

    // 4. Bottom progress bar
    const barH = 6;
    const barY = H - barH;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, barY, W, barH);

    const ratio =
      state.duration > 0 ? Math.min(1, Math.max(0, state.currentTime / state.duration)) : 0;
    if (ratio > 0) {
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = assets.glowRgba;
      ctx.shadowBlur = 10;
      ctx.fillRect(0, barY, W * ratio, barH);
      ctx.restore();
    }
  }

  private drawHeader(
    ctx: CanvasRenderingContext2D,
    state: PipRenderState,
    assets: PreparedTrackAssets,
    marginX: number,
    W: number
  ) {
    const track = state.track!;
    const thumbSize = 64;
    const thumbX = marginX;
    const thumbY = 30;

    // Mini album cover thumbnail
    ctx.save();
    drawRoundedRectPath(ctx, thumbX, thumbY, thumbSize, thumbSize, 14);
    ctx.clip();
    if (assets.artworkLoaded && assets.artworkImage) {
      drawCoverImage(ctx, assets.artworkImage, thumbX, thumbY, thumbSize, thumbSize);
    } else {
      ctx.fillStyle = track.dominantColor || '#262936';
      ctx.fillRect(thumbX, thumbY, thumbSize, thumbSize);
    }
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, thumbX, thumbY, thumbSize, thumbSize, 14);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Right side time display
    const timeText = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
    ctx.font = `500 20px ${MONO_FAMILY}`;
    ctx.fillStyle = 'rgba(242, 239, 234, 0.68)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const timeWidth = ctx.measureText(timeText).width;
    ctx.fillText(timeText, W - marginX, thumbY + thumbSize / 2);

    // Title + Artist
    const infoX = thumbX + thumbSize + 20;
    const maxInfoW = W - marginX - infoX - timeWidth - 28;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = `700 25px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fillText(truncateText(ctx, track.title, maxInfoW), infoX, thumbY + 21);

    ctx.font = `500 19px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(242, 239, 234, 0.66)';
    ctx.fillText(truncateText(ctx, track.artist, maxInfoW), infoX, thumbY + 49);

    // Subtle hairline separator
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(marginX, thumbY + thumbSize + 18, W - marginX * 2, 1.5);
  }

  private drawArtworkOnlyHero(
    ctx: CanvasRenderingContext2D,
    state: PipRenderState,
    assets: PreparedTrackAssets
  ) {
    const track = state.track!;
    const W = PIP_CANVAS_WIDTH;
    const artSize = 276;
    const artX = (W - artSize) / 2;
    const artY = 66;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 18;
    drawRoundedRectPath(ctx, artX, artY, artSize, artSize, 26);
    ctx.fillStyle = track.dominantColor || '#262936';
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, artX, artY, artSize, artSize, 26);
    ctx.clip();
    if (assets.artworkLoaded && assets.artworkImage) {
      drawCoverImage(ctx, assets.artworkImage, artX, artY, artSize, artSize);
    }
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 36px ${FONT_FAMILY}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(truncateText(ctx, track.title, W - 120), W / 2, artY + artSize + 56);

    ctx.font = `500 24px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(242, 239, 234, 0.72)';
    ctx.fillText(truncateText(ctx, track.artist, W - 160), W / 2, artY + artSize + 98);
  }

  private drawLyricBlockAt(
    ctx: CanvasRenderingContext2D,
    line: LyricLine,
    centerX: number,
    centerY: number,
    maxTextW: number,
    effectiveTime: number,
    assets: PreparedTrackAssets,
    romanizationMaps: LineRomanizationMaps,
    showRomanization: boolean,
    options: {
      focus: number; // 1 = active centered, 0 = distant
      isWordMode: boolean;
      isActiveSlot: boolean;
      lineProgress: number;
      isMainTrackActive: boolean;
      isBgTrackActive: boolean;
      scale: number;
      opacity: number;
    }
  ): number {
    const mainWords =
      options.isWordMode && line.words && line.words.length > 0 ? line.words : null;
    const bgWords =
      options.isWordMode && line.backgroundWords && line.backgroundWords.length > 0
        ? line.backgroundWords
        : null;
    const romWords = showRomanization ? romanizationMaps.romanizedWordsMap[line.id] : undefined;
    const bgRomWords = showRomanization
      ? romanizationMaps.bgRomanizedWordsMap[line.id]
      : undefined;

    // Fit main vocal line cleanly (up to 2 lines)
    const mainFontCandidates = line.isBackgroundOnly ? [36, 32, 28] : [48, 42, 37, 33];
    let chosenMainFont = mainFontCandidates[mainFontCandidates.length - 1];
    let mainRows: MeasuredLineRow[] = [];
    let mainPlainLines: string[] = [];

    if (mainWords) {
      for (const size of mainFontCandidates) {
        ctx.font = `700 ${size}px ${FONT_FAMILY}`;
        const layout = layoutWordClustersToLines(
          ctx,
          mainWords,
          maxTextW,
          effectiveTime,
          options.isActiveSlot && options.isMainTrackActive,
          2
        );
        chosenMainFont = size;
        mainRows = layout.rows;
        if (!layout.overflows) break;
      }
    } else {
      for (const size of mainFontCandidates) {
        ctx.font = `700 ${size}px ${FONT_FAMILY}`;
        const wrapped = wrapPlainText(ctx, line.text, maxTextW, 2);
        chosenMainFont = size;
        mainPlainLines = wrapped;
        if (wrapped.length <= 2) break;
      }
    }

    const mainLineHeight = Math.round(chosenMainFont * LYRIC_VISUAL_SPEC.lineHeightMain);
    const mainRowCount = mainWords
      ? Math.max(1, mainRows.length)
      : Math.max(1, mainPlainLines.length);
    const mainHeight = mainRowCount * mainLineHeight;

    // Smoothly blend secondary details (romanization & background vocals) so block height never pops mid-glide
    const rawReveal = Math.max(0, Math.min(1, (options.focus - 0.12) / 0.5));
    const secondaryReveal = rawReveal * rawReveal * (3 - 2 * rawReveal);

    const romFont = 22;
    const romLineHeight = 30;
    let romRows: MeasuredLineRow[] = [];
    let romPlainLines: string[] = [];
    if (options.isWordMode && romWords && romWords.length > 0) {
      ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${romFont}px ${ROMAN_FAMILY}`;
      romRows = layoutWordClustersToLines(
        ctx,
        romWords,
        maxTextW,
        effectiveTime,
        options.isActiveSlot && options.isMainTrackActive,
        2
      ).rows;
    } else if (!options.isWordMode && (line.romanized || romWords?.length)) {
      const romStr =
        line.romanized ||
        (romWords ?? []).map((w) => (w.joinWithNext ? w.text : `${w.text} `)).join('').trim();
      if (romStr) {
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${romFont}px ${ROMAN_FAMILY}`;
        romPlainLines = wrapPlainText(ctx, romStr, maxTextW, 2);
      }
    }
    const romHeight =
      romRows.length > 0
        ? 8 + romRows.length * romLineHeight
        : romPlainLines.length > 0
          ? 8 + romPlainLines.length * romLineHeight
          : 0;

    const bgFont = 25;
    const bgLineHeight = 33;
    let bgRows: MeasuredLineRow[] = [];
    let bgPlainLines: string[] = [];
    if (bgWords) {
      ctx.font = `${LYRIC_VISUAL_SPEC.weightBg} ${bgFont}px ${FONT_FAMILY}`;
      bgRows = layoutWordClustersToLines(
        ctx,
        bgWords,
        maxTextW,
        effectiveTime,
        options.isActiveSlot && options.isBgTrackActive,
        2
      ).rows;
    } else if (line.backgroundText) {
      ctx.font = `${LYRIC_VISUAL_SPEC.weightBg} ${bgFont}px ${FONT_FAMILY}`;
      bgPlainLines = wrapPlainText(ctx, line.backgroundText, maxTextW, 1);
    }
    const bgHeight =
      bgRows.length > 0
        ? 10 + bgRows.length * bgLineHeight
        : bgPlainLines.length > 0
          ? 10 + bgPlainLines.length * bgLineHeight
          : 0;

    const bgRomFont = 18;
    const bgRomLineHeight = 24;
    let bgRomRows: MeasuredLineRow[] = [];
    let bgRomPlainLines: string[] = [];
    if (options.isWordMode && bgRomWords && bgRomWords.length > 0) {
      ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${bgRomFont}px ${ROMAN_FAMILY}`;
      bgRomRows = layoutWordClustersToLines(
        ctx,
        bgRomWords,
        maxTextW,
        effectiveTime,
        options.isActiveSlot && options.isBgTrackActive,
        1
      ).rows;
    } else if (!options.isWordMode && (line.backgroundRomanized || bgRomWords?.length)) {
      const bgRomStr =
        line.backgroundRomanized ||
        (bgRomWords ?? []).map((w) => (w.joinWithNext ? w.text : `${w.text} `)).join('').trim();
      if (bgRomStr) {
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${bgRomFont}px ${ROMAN_FAMILY}`;
        bgRomPlainLines = wrapPlainText(ctx, bgRomStr, maxTextW, 1);
      }
    }
    const bgRomHeight =
      bgRomRows.length > 0
        ? 4 + bgRomRows.length * bgRomLineHeight
        : bgRomPlainLines.length > 0
          ? 4 + bgRomPlainLines.length * bgRomLineHeight
          : 0;

    // Keep full measured height for vertical centering so lines never jump up/down as secondary details fade in
    const fullSecondaryHeight = romHeight + bgHeight + bgRomHeight;
    const totalBlockH = mainHeight + fullSecondaryHeight;
    const leftX = centerX - maxTextW / 2;
    const baseOpacity = Math.max(0, Math.min(1, options.opacity));

    ctx.save();
    ctx.globalAlpha = baseOpacity;
    ctx.translate(leftX, centerY);
    ctx.scale(options.scale, options.scale);

    // Center strictly around the main line when unfocused, gliding smoothly to full block center as details appear
    let cursorY = -(mainHeight + fullSecondaryHeight * secondaryReveal) / 2;
    const litMain = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.lit);
    const dimMainActive = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.wordUpcoming);
    const inactiveMain = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.inactiveLine);

    // 1. Main Vocal (left-aligned, matching SyncedLyricsList 1:1)
    ctx.font = `${line.isBackgroundOnly ? LYRIC_VISUAL_SPEC.weightBg : LYRIC_VISUAL_SPEC.weightMain} ${chosenMainFont}px ${FONT_FAMILY}`;
    if (mainWords) {
      drawAnimatedWordRows(ctx, mainRows, 0, cursorY, mainLineHeight, chosenMainFont, {
        trackActive: options.isActiveSlot && options.isMainTrackActive,
        isPrimaryMain: !line.isBackgroundOnly,
        glowRgba: 'rgba(255, 255, 255, 0.36)',
        dimColor: options.isActiveSlot ? dimMainActive : inactiveMain,
        pastColor: litMain,
        litColor: litMain,
      });
    } else {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < mainPlainLines.length; i++) {
        const text = mainPlainLines[i];
        const y = cursorY + i * mainLineHeight + mainLineHeight / 2;
        if (options.isActiveSlot && options.isMainTrackActive) {
          ctx.fillStyle = litMain;
          ctx.fillText(text, 0, y);
        } else {
          ctx.fillStyle = options.isActiveSlot ? litMain : inactiveMain;
          ctx.fillText(text, 0, y);
        }
      }
    }
    cursorY += mainHeight;

    // 2. Animated Romanization (smoothly faded with secondaryReveal)
    if (secondaryReveal > 0.02) {
      ctx.save();
      ctx.globalAlpha = baseOpacity * secondaryReveal;
      const romLit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.romLit);
      const romUnlit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.romUnlit);
      const romInactive = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.romInactive);

      if (romRows.length > 0) {
        cursorY += 8;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${romFont}px ${ROMAN_FAMILY}`;
        drawAnimatedWordRows(ctx, romRows, 0, cursorY, romLineHeight, romFont, {
          trackActive: options.isActiveSlot && options.isMainTrackActive,
          isPrimaryMain: false,
          glowRgba: 'rgba(255, 255, 255, 0.2)',
          dimColor: options.isActiveSlot ? romUnlit : romInactive,
          pastColor: romLit,
          litColor: romLit,
        });
        cursorY += romRows.length * romLineHeight;
      } else if (romPlainLines.length > 0) {
        cursorY += 8;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${romFont}px ${ROMAN_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle =
          options.isActiveSlot && options.isMainTrackActive ? romLit : romInactive;
        for (let i = 0; i < romPlainLines.length; i++) {
          ctx.fillText(romPlainLines[i], 0, cursorY + i * romLineHeight + romLineHeight / 2);
        }
        cursorY += romPlainLines.length * romLineHeight;
      }

      // 3. Background Vocal
      const bgLit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.bgLit);
      const bgUnlit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.bgUnlit);

      if (bgRows.length > 0) {
        cursorY += 10;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightBg} ${bgFont}px ${FONT_FAMILY}`;
        drawAnimatedWordRows(ctx, bgRows, 0, cursorY, bgLineHeight, bgFont, {
          trackActive: options.isActiveSlot && options.isBgTrackActive,
          isPrimaryMain: false,
          glowRgba: 'rgba(255, 255, 255, 0.18)',
          dimColor: bgUnlit,
          pastColor: bgLit,
          litColor: bgLit,
        });
        cursorY += bgRows.length * bgLineHeight;
      } else if (bgPlainLines.length > 0) {
        cursorY += 10;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightBg} ${bgFont}px ${FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = options.isActiveSlot && options.isBgTrackActive ? bgLit : lyricInkRgba(0.56);
        ctx.fillText(bgPlainLines[0], 0, cursorY + bgLineHeight / 2);
        cursorY += bgLineHeight;
      }

      // 4. Background Romanization
      const bgRomLit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.bgRomLit);
      const bgRomUnlit = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.bgRomUnlit);

      if (bgRomRows.length > 0) {
        cursorY += 4;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${bgRomFont}px ${ROMAN_FAMILY}`;
        drawAnimatedWordRows(ctx, bgRomRows, 0, cursorY, bgRomLineHeight, bgRomFont, {
          trackActive: options.isActiveSlot && options.isBgTrackActive,
          isPrimaryMain: false,
          glowRgba: 'rgba(255, 255, 255, 0.15)',
          dimColor: bgRomUnlit,
          pastColor: bgRomLit,
          litColor: bgRomLit,
        });
      } else if (bgRomPlainLines.length > 0) {
        cursorY += 4;
        ctx.font = `${LYRIC_VISUAL_SPEC.weightRoman} ${bgRomFont}px ${ROMAN_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = options.isActiveSlot && options.isBgTrackActive ? bgRomLit : lyricInkRgba(0.52);
        ctx.fillText(bgRomPlainLines[0], 0, cursorY + bgRomLineHeight / 2);
      }
      ctx.restore();
    }

    ctx.restore();
    return totalBlockH;
  }

  private drawLyricsStage(
    ctx: CanvasRenderingContext2D,
    state: PipRenderState,
    assets: PreparedTrackAssets,
    structured: LyricRecord,
    romanizationMaps: LineRomanizationMaps,
    maxTextW: number,
    W: number,
    H: number
  ) {
    const centerX = W / 2;
    const stageTop = 122;
    const stageBottom = H - 16;
    const stageHeight = stageBottom - stageTop;
    const stageMidY = stageTop + stageHeight / 2;

    const effectiveTime =
      state.currentTime + DEFAULT_LYRIC_LEAD_SEC - structured.offsetMs / 1000;

    const {
      activeLineIndex,
      isInterlude,
      interludeProgress,
      lineProgress,
      isMainTrackActive,
      isBgTrackActive,
    } = resolveActiveLyricState(structured, effectiveTime);

    // Smoothly glide camera position UP (next line) or DOWN (seeking backward!)
    const trackKey = `${state.track!.id}|${structured.lines.length}`;
    const rawTarget = isInterlude
      ? activeLineIndex === -1
        ? -0.6
        : activeLineIndex + 0.5
      : Math.max(0, activeLineIndex);

    const dt =
      this.lastRenderNowMs > 0
        ? Math.min(0.25, Math.max(0.004, (state.nowMs - this.lastRenderNowMs) / 1000))
        : 0.016;
    this.lastRenderNowMs = state.nowMs;

    if (!this.scrollInitialized || this.scrollTrackKey !== trackKey) {
      this.scrollPos = rawTarget;
      this.scrollTrackKey = trackKey;
      this.scrollInitialized = true;
    } else {
      const diff = rawTarget - this.scrollPos;
      if (Math.abs(diff) > 0.001) {
        // Smooth exponential ease-out camera glide with no teleport snaps
        const smoothing = 1 - Math.exp(-7.2 * dt);
        const step = diff * smoothing;
        const maxStep = 6 * dt;
        this.scrollPos +=
          Math.abs(diff) > 3.5 ? Math.sign(step) * Math.min(Math.abs(step), maxStep) : step;
      } else {
        this.scrollPos = rawTarget;
      }
    }

    // Clip to the lyrics viewport so gliding lines enter and leave cleanly below header
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, stageTop, W, stageHeight);
    ctx.clip();

    const slotSpacing = 128;
    const minIdx = Math.max(0, Math.floor(this.scrollPos) - 3);
    const maxIdx = Math.min(structured.lines.length - 1, Math.ceil(this.scrollPos) + 3);

    for (let i = minIdx; i <= maxIdx; i++) {
      const line = structured.lines[i];
      const rel = i - this.scrollPos;
      const absDist = Math.abs(rel);
      const y = stageMidY + rel * slotSpacing;

      if (y < stageTop - 110 || y > stageBottom + 110) continue;

      // Focus factor: 1.0 when centered, tapering gently above & below
      const focus = Math.max(0, 1 - absDist * 0.92);
      const scale = 0.80 + 0.20 * Math.pow(focus, 1.35);

      // Edge fade so lines glide smoothly in & out without harsh clipping
      const edgeFadeTop = Math.min(1, Math.max(0, (y - stageTop) / 76));
      const edgeFadeBottom = Math.min(1, Math.max(0, (stageBottom - y) / 76));
      const edgeFade = Math.min(edgeFadeTop, edgeFadeBottom);

      const baseOpacity =
        absDist < 0.05
          ? 1.0
          : absDist < 1.0
            ? 0.40 + (1 - absDist) * 0.60
            : Math.max(0.12, 0.40 - (absDist - 1) * 0.16);
      const opacity = baseOpacity * edgeFade;

      const isActiveSlot = !isInterlude && i === activeLineIndex && absDist < 0.45;

      this.drawLyricBlockAt(
        ctx,
        line,
        centerX,
        y,
        maxTextW,
        effectiveTime,
        assets,
        romanizationMaps,
        state.showRomanization,
        {
          focus,
          isWordMode: structured.syncMode === 'word',
          isActiveSlot,
          lineProgress,
          isMainTrackActive,
          isBgTrackActive,
          scale,
          opacity,
        }
      );
    }

    // Breathing instrumental interlude dots (left-aligned, matching .sl-dot-line 1:1)
    if (isInterlude) {
      const interludeTarget = activeLineIndex === -1 ? -0.6 : activeLineIndex + 0.5;
      const rel = interludeTarget - this.scrollPos;
      const interludeY = stageMidY + rel * slotSpacing;
      const interludeAlpha = Math.max(0, 1 - Math.abs(rel) * 1.4);

      if (interludeAlpha > 0.02) {
        const pulse = state.nowMs / 1000;
        const leftX = centerX - maxTextW / 2 + 12;
        const spacing = 26;
        ctx.save();
        ctx.globalAlpha = interludeAlpha;
        for (let i = 0; i < LYRIC_VISUAL_SPEC.dotCount; i++) {
          const wave = 0.5 + 0.5 * Math.sin(pulse * 4.4 - i * 0.9);
          const radius = 6.5 + wave * 3.5;
          ctx.save();
          ctx.globalAlpha = interludeAlpha * (0.28 + wave * 0.68);
          ctx.fillStyle = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.lit);
          ctx.beginPath();
          ctx.arc(leftX + i * spacing, interludeY, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
    }

    ctx.restore();
  }
}
