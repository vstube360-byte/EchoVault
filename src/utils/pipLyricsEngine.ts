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
import { Spring } from './lyrics/spicy/Spring';
import {
  Clamp,
  getSlowWordMotionFactor,
  RefreshedLift,
  RefreshedSweep,
} from './lyrics/spicy/Animator/Lyrics/LyricsAnimator';

export const PIP_CANVAS_WIDTH = 960;
export const PIP_CANVAS_HEIGHT = 540;

const FONT_DISPLAY = LYRIC_VISUAL_SPEC.fontDisplay;
const FONT_ROMAN = LYRIC_VISUAL_SPEC.fontRoman;
const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

interface PreparedAssets {
  key: string;
  backdrop: HTMLCanvasElement;
  artwork: HTMLImageElement | null;
  artworkReady: boolean;
}

interface MeasuredWord {
  text: string;
  start: number;
  end: number;
  x: number;
  w: number;
  reach: number;
}

interface MeasuredRow {
  words: MeasuredWord[];
  plainText: string;
  yOffset: number;
  height: number;
  fontSize: number;
  font: string;
  fade: number;
  kind: 'main' | 'rom' | 'bg' | 'bgRom';
}

interface MeasuredLineBlock {
  index: number;
  line: LyricLine;
  rows: MeasuredRow[];
  totalHeight: number;
  centerY: number;
}

interface CachedLayout {
  key: string;
  blocks: MeasuredLineBlock[];
  interludeAnchorY: Map<number, number>;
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

function getLiftSpringValue(elapsedMs: number): number {
  if (elapsedMs <= 0) return 0;
  const { Omega: w, Damping: z } = RefreshedLift;
  const t = elapsedMs / 1000;
  const decay = Math.exp(-z * w * t);
  if (decay < 1e-4) return 1;
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - decay * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCover(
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
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, dx, dy, dw, dh);
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (!text || ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) {
    out = out.slice(0, -1).trimEnd();
  }
  return `${out}…`;
}

function wrapPlain(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxRows: number): string[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const rows: string[] = [];
  let line = '';
  for (const tok of tokens) {
    const next = line ? `${line} ${tok}` : tok;
    if (ctx.measureText(next).width <= maxW) {
      line = next;
    } else {
      if (line) rows.push(line);
      line = tok;
      if (rows.length >= maxRows - 1) break;
    }
  }
  if (line) rows.push(line);
  if (rows.length > maxRows) rows.length = maxRows;
  if (rows.length > 0 && ctx.measureText(rows[rows.length - 1]).width > maxW) {
    rows[rows.length - 1] = truncate(ctx, rows[rows.length - 1], maxW);
  }
  return rows;
}

function paintBackdrop(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement | null,
  primaryColor: string,
  secondaryColor: string
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#08090D';
  ctx.fillRect(0, 0, W, H);

  if (img && img.complete && img.naturalWidth > 0) {
    const tiny = document.createElement('canvas');
    tiny.width = 48;
    tiny.height = 27;
    const tctx = tiny.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      drawCover(tctx, img, 0, 0, tiny.width, tiny.height);
      ctx.save();
      ctx.globalAlpha = 0.72;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, -36, -36, W + 72, H + 72);
      ctx.restore();
    }
  } else {
    const g1 = ctx.createRadialGradient(W * 0.2, H * 0.22, 12, W * 0.2, H * 0.22, W * 0.72);
    g1.addColorStop(0, primaryColor);
    g1.addColorStop(1, 'rgba(8, 9, 13, 0)');
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(W * 0.82, H * 0.8, 12, W * 0.82, H * 0.8, W * 0.65);
    g2.addColorStop(0, secondaryColor);
    g2.addColorStop(1, 'rgba(8, 9, 13, 0)');
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  const scrim = ctx.createLinearGradient(0, 0, 0, H);
  scrim.addColorStop(0, 'rgba(6, 7, 10, 0.58)');
  scrim.addColorStop(0.32, 'rgba(6, 7, 10, 0.36)');
  scrim.addColorStop(0.76, 'rgba(6, 7, 10, 0.46)');
  scrim.addColorStop(1, 'rgba(5, 6, 9, 0.76)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, H);
}

/**
 * Streams a pixel mirror of the main lyrics directly into native OS Video PiP
 * (used on iPadOS Safari where Apple forbids DOM inside the system PiP window).
 *
 * Reuses the exact same physics and sweep math as SyncedLyricsList:
 * - Spring(0, 1.55, 0.96) critically-damped scrolling camera over real measured row heights
 * - RefreshedSweep continuous row-wide feather edge (zero per-word stall/pop)
 * - getSlowWordMotionFactor + RefreshedLift spring for sustained notes
 * - LYRIC_VISUAL_SPEC typography and ink tokens
 */
export class PipLyricsCanvasRenderer {
  private assets: PreparedAssets | null = null;
  private lyricRef: LyricRecord | null = null;
  private structured: LyricRecord | null = null;
  private romMaps: LineRomanizationMaps = {
    hasOtherLanguageLyrics: false,
    romanizedWordsMap: {},
    bgRomanizedWordsMap: {},
  };
  private layoutCache: CachedLayout | null = null;
  private scrollSpring = new Spring(0, 1.55, 0.96);
  private scrollTrackKey = '';
  private scrollReady = false;
  private lastNowMs = 0;
  private onAssetLoaded?: () => void;

  constructor(onAssetLoaded?: () => void) {
    this.onAssetLoaded = onAssetLoaded;
  }

  private ensureAssets(track: TrackRecord, palette: DynamicArtworkPalette | null): PreparedAssets {
    const primary = palette?.artPrimary || track.dominantColor || '#4B3A2A';
    const secondary = palette?.artSecondary || track.dominantColor || '#262936';
    const key = `${track.id}|${track.artworkUrl || ''}|${primary}|${secondary}`;
    if (this.assets?.key === key) return this.assets;

    const backdrop = document.createElement('canvas');
    backdrop.width = PIP_CANVAS_WIDTH;
    backdrop.height = PIP_CANVAS_HEIGHT;
    paintBackdrop(backdrop, null, primary, secondary);

    const prepared: PreparedAssets = {
      key,
      backdrop,
      artwork: null,
      artworkReady: false,
    };
    this.assets = prepared;

    if (track.artworkUrl) {
      const img = new Image();
      if (/^https?:/i.test(track.artworkUrl)) img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (this.assets?.key !== key) return;
        prepared.artwork = img;
        prepared.artworkReady = true;
        paintBackdrop(backdrop, img, primary, secondary);
        this.onAssetLoaded?.();
      };
      img.src = track.artworkUrl;
    }

    return prepared;
  }

  private ensureLyric(lyric: LyricRecord | null) {
    if (this.lyricRef === lyric) return;
    this.lyricRef = lyric;
    this.structured = lyric ? ensureStructuredLyricRecord(lyric) : null;
    this.romMaps = buildLineRomanizationMaps(this.structured);
    this.layoutCache = null;
  }

  private buildWordRows(
    ctx: CanvasRenderingContext2D,
    words: LyricWord[],
    maxW: number,
    fontSize: number,
    font: string,
    lineHeight: number,
    kind: MeasuredRow['kind'],
    startYOffset: number,
    maxRows: number
  ): { rows: MeasuredRow[]; usedHeight: number } {
    ctx.font = font;
    const clusters = groupWordsIntoClusters(words);
    const spaceW = ctx.measureText(' ').width * 1.04;
    const fade = fontSize * RefreshedSweep.FadeEm;

    const measuredClusters = clusters.map((cluster) => {
      const items = cluster.map((w) => ({
        word: w,
        w: Math.max(1, ctx.measureText(w.text).width),
      }));
      const width = items.reduce((sum, it) => sum + it.w, 0);
      return { items, width };
    });

    const lines: Array<typeof measuredClusters> = [];
    let cur: typeof measuredClusters = [];
    let curW = 0;
    for (const mc of measuredClusters) {
      const add = cur.length === 0 ? mc.width : spaceW + mc.width;
      if (cur.length > 0 && curW + add > maxW) {
        lines.push(cur);
        cur = [mc];
        curW = mc.width;
        if (lines.length >= maxRows) break;
      } else {
        cur.push(mc);
        curW += add;
      }
    }
    if (cur.length > 0 && lines.length < maxRows) lines.push(cur);

    const rows: MeasuredRow[] = [];
    let y = startYOffset;
    for (const rowClusters of lines) {
      let x = 0;
      const flatWords: MeasuredWord[] = [];
      for (let c = 0; c < rowClusters.length; c++) {
        const cl = rowClusters[c];
        for (const it of cl.items) {
          flatWords.push({
            text: it.word.text,
            start: it.word.startTime,
            end: Math.max(it.word.startTime + 0.05, it.word.endTime),
            x,
            w: it.w,
            reach: 0,
          });
          x += it.w;
        }
        if (c < rowClusters.length - 1) x += spaceW;
      }
      for (let i = 0; i < flatWords.length; i++) {
        const fw = flatWords[i];
        const isRowEnd = i === flatWords.length - 1;
        const len = fw.text.trim().length;
        fw.reach = isRowEnd
          ? RefreshedSweep.Reach.RowEnd
          : len <= 2
            ? RefreshedSweep.Reach.Short
            : RefreshedSweep.Reach.Word;
      }
      rows.push({
        words: flatWords,
        plainText: '',
        yOffset: y,
        height: lineHeight,
        fontSize,
        font,
        fade,
        kind,
      });
      y += lineHeight;
    }

    return { rows, usedHeight: y - startYOffset };
  }

  private ensureLayout(
    ctx: CanvasRenderingContext2D,
    trackId: string,
    showRomanization: boolean,
    maxW: number
  ): CachedLayout {
    const structured = this.structured!;
    const key = `${trackId}|${structured.lines.length}|${structured.updatedAt || 0}|${showRomanization ? 1 : 0}|${maxW}`;
    if (this.layoutCache?.key === key) return this.layoutCache;

    const blocks: MeasuredLineBlock[] = [];
    const interludeAnchorY = new Map<number, number>();
    const blockGap = 42;
    let cursorY = 0;

    for (let i = 0; i < structured.lines.length; i++) {
      const line = structured.lines[i];
      const rows: MeasuredRow[] = [];
      let localY = 0;

      const isWord = structured.syncMode === 'word';
      const mainSize = line.isBackgroundOnly ? 32 : 42;
      const mainLH = Math.round(mainSize * LYRIC_VISUAL_SPEC.lineHeightMain);
      const mainFont = `${line.isBackgroundOnly ? LYRIC_VISUAL_SPEC.weightBg : LYRIC_VISUAL_SPEC.weightMain} ${mainSize}px ${FONT_DISPLAY}`;

      if (isWord && line.words?.length) {
        const built = this.buildWordRows(ctx, line.words, maxW, mainSize, mainFont, mainLH, 'main', localY, 2);
        rows.push(...built.rows);
        localY += built.usedHeight;
      } else {
        ctx.font = mainFont;
        const wrapped = wrapPlain(ctx, line.text, maxW, 2);
        for (const text of wrapped) {
          rows.push({
            words: [],
            plainText: text,
            yOffset: localY,
            height: mainLH,
            fontSize: mainSize,
            font: mainFont,
            fade: mainSize * RefreshedSweep.FadeEm,
            kind: 'main',
          });
          localY += mainLH;
        }
      }

      if (showRomanization) {
        const romWords = this.romMaps.romanizedWordsMap[line.id];
        const romSize = 20;
        const romLH = 28;
        const romFont = `${LYRIC_VISUAL_SPEC.weightRoman} ${romSize}px ${FONT_ROMAN}`;
        if (isWord && romWords?.length) {
          localY += 6;
          const built = this.buildWordRows(ctx, romWords, maxW, romSize, romFont, romLH, 'rom', localY, 2);
          rows.push(...built.rows);
          localY += built.usedHeight;
        } else if (line.romanized) {
          ctx.font = romFont;
          const wrapped = wrapPlain(ctx, line.romanized, maxW, 2);
          if (wrapped.length > 0) localY += 6;
          for (const text of wrapped) {
            rows.push({
              words: [],
              plainText: text,
              yOffset: localY,
              height: romLH,
              fontSize: romSize,
              font: romFont,
              fade: romSize * 0.95,
              kind: 'rom',
            });
            localY += romLH;
          }
        }
      }

      const bgWords = isWord && line.backgroundWords?.length ? line.backgroundWords : null;
      const bgSize = 24;
      const bgLH = 32;
      const bgFont = `${LYRIC_VISUAL_SPEC.weightBg} ${bgSize}px ${FONT_DISPLAY}`;
      if (bgWords) {
        localY += 8;
        const built = this.buildWordRows(ctx, bgWords, maxW, bgSize, bgFont, bgLH, 'bg', localY, 2);
        rows.push(...built.rows);
        localY += built.usedHeight;
      } else if (line.backgroundText) {
        ctx.font = bgFont;
        const wrapped = wrapPlain(ctx, line.backgroundText, maxW, 1);
        if (wrapped.length > 0) localY += 8;
        for (const text of wrapped) {
          rows.push({
            words: [],
            plainText: text,
            yOffset: localY,
            height: bgLH,
            fontSize: bgSize,
            font: bgFont,
            fade: bgSize * RefreshedSweep.FadeEm,
            kind: 'bg',
          });
          localY += bgLH;
        }
      }

      const totalHeight = Math.max(mainLH, localY);
      const centerY = cursorY + totalHeight / 2;
      blocks.push({ index: i, line, rows, totalHeight, centerY });
      interludeAnchorY.set(i, cursorY + totalHeight + blockGap / 2);
      cursorY += totalHeight + blockGap;
    }

    interludeAnchorY.set(-1, -44);

    this.layoutCache = { key, blocks, interludeAnchorY };
    return this.layoutCache;
  }

  private drawSweptRow(
    ctx: CanvasRenderingContext2D,
    row: MeasuredRow,
    leftX: number,
    rowTopY: number,
    effectiveTime: number,
    isActiveLine: boolean,
    isTrackActive: boolean
  ) {
    const midY = rowTopY + row.height / 2;
    ctx.font = row.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const litAlpha =
      row.kind === 'main'
        ? LYRIC_VISUAL_SPEC.alpha.lit
        : row.kind === 'rom'
          ? LYRIC_VISUAL_SPEC.alpha.romLit
          : row.kind === 'bg'
            ? LYRIC_VISUAL_SPEC.alpha.bgLit
            : LYRIC_VISUAL_SPEC.alpha.bgRomLit;
    const unlitAlpha =
      row.kind === 'main'
        ? LYRIC_VISUAL_SPEC.alpha.wordUpcoming
        : row.kind === 'rom'
          ? LYRIC_VISUAL_SPEC.alpha.romUnlit
          : row.kind === 'bg'
            ? LYRIC_VISUAL_SPEC.alpha.bgUnlit
            : LYRIC_VISUAL_SPEC.alpha.bgRomUnlit;
    const inactiveAlpha =
      row.kind === 'rom' ? LYRIC_VISUAL_SPEC.alpha.romInactive : LYRIC_VISUAL_SPEC.alpha.inactiveLine;

    const litColor = lyricInkRgba(litAlpha);
    const dimColor = lyricInkRgba(isActiveLine ? unlitAlpha : inactiveAlpha);

    if (row.words.length === 0) {
      ctx.fillStyle = isActiveLine ? litColor : dimColor;
      ctx.fillText(row.plainText, leftX, midY);
      return;
    }

    if (!isActiveLine || !isTrackActive) {
      ctx.fillStyle = dimColor;
      for (let i = 0; i < row.words.length; i++) {
        ctx.fillText(row.words[i].text, leftX + row.words[i].x, midY);
      }
      return;
    }

    // Exact RefreshedSweep continuous row-wide feather edge (matches LyricsAnimator.ts 1:1)
    const words = row.words;
    const half = row.fade / 2;
    const edges = new Array<number>(words.length).fill(-Infinity);
    let reached = -Infinity;
    let carried = -Infinity;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const startEdge = w.x - half;
      const from = i === 0 ? startEdge : Math.max(startEdge, carried);
      const to = Math.max(from, w.x + w.w + row.fade * w.reach - half);
      carried = to;

      let at = -Infinity;
      if (effectiveTime >= w.end) {
        at = to;
        const litEnd = w.x + w.w + half;
        if (i === words.length - 1 && to < litEnd) {
          at = to + (litEnd - to) * Math.min(1, (effectiveTime - w.end) / (RefreshedSweep.RushMs / 1000));
        }
      } else if (effectiveTime > w.start) {
        const share = (effectiveTime - w.start) / Math.max(0.001, w.end - w.start);
        at = from + (to - from) * share;
      }
      edges[i] = at;
      if (at > reached) reached = at;
    }

    let before = -Infinity;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const at = edges[i];
      if (effectiveTime >= w.end) edges[i] = reached;
      else if (effectiveTime <= w.start) edges[i] = before;
      if (at > before) before = at;
    }

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const edge = edges[i];
      const tx = leftX + w.x;

      // Exact slow-word motion scaling from LyricsAnimator.ts
      const durMs = Math.max(1, (w.end - w.start) * 1000);
      const slowFactor = row.kind === 'main' ? getSlowWordMotionFactor(durMs) : 0;
      const liftY =
        slowFactor > 0
          ? -RefreshedLift.Em * row.fontSize * (0.45 + 1.4 * slowFactor) * getLiftSpringValue((effectiveTime - w.start) * 1000)
          : 0;

      if (edge === -Infinity || edge + half <= w.x) {
        ctx.fillStyle = dimColor;
        ctx.fillText(w.text, tx, midY + liftY);
      } else if (edge - half >= w.x + w.w) {
        ctx.fillStyle = litColor;
        ctx.fillText(w.text, tx, midY + liftY);
      } else {
        const gStart = edge - half - w.x;
        const gEnd = edge + half - w.x;
        const grad = ctx.createLinearGradient(tx + gStart, midY, tx + gEnd, midY);
        grad.addColorStop(0, litColor);
        grad.addColorStop(1, dimColor);
        ctx.fillStyle = grad;
        ctx.fillText(w.text, tx, midY + liftY);
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D, state: PipRenderState): void {
    const W = PIP_CANVAS_WIDTH;
    const H = PIP_CANVAS_HEIGHT;

    if (!state.track) {
      ctx.fillStyle = '#08090D';
      ctx.fillRect(0, 0, W, H);
      ctx.font = `600 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Select a song to start Picture-in-Picture', W / 2, H / 2);
      this.scrollReady = false;
      return;
    }

    const assets = this.ensureAssets(state.track, state.palette);
    this.ensureLyric(state.lyric);
    ctx.drawImage(assets.backdrop, 0, 0, W, H);

    const hasLyrics = Boolean(this.structured && this.structured.lines.length > 0);
    const marginX = 56;
    const maxTextW = W - marginX * 2;

    if (!hasLyrics) {
      const artSize = 276;
      const artX = (W - artSize) / 2;
      const artY = 66;
      ctx.save();
      drawRoundedRect(ctx, artX, artY, artSize, artSize, 26);
      ctx.clip();
      if (assets.artworkReady && assets.artwork) {
        drawCover(ctx, assets.artwork, artX, artY, artSize, artSize);
      } else {
        ctx.fillStyle = state.track.dominantColor || '#262936';
        ctx.fillRect(artX, artY, artSize, artSize);
      }
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 34px ${FONT_DISPLAY}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncate(ctx, state.track.title, W - 120), W / 2, artY + artSize + 52);
      ctx.font = `500 22px ${FONT_DISPLAY}`;
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.fillText(truncate(ctx, state.track.artist, W - 160), W / 2, artY + artSize + 92);
    } else {
      // Minimal header matching IpadMiniPlayer
      const thumbSize = 56;
      const thumbY = 28;
      ctx.save();
      drawRoundedRect(ctx, marginX, thumbY, thumbSize, thumbSize, 13);
      ctx.clip();
      if (assets.artworkReady && assets.artwork) {
        drawCover(ctx, assets.artwork, marginX, thumbY, thumbSize, thumbSize);
      } else {
        ctx.fillStyle = state.track.dominantColor || '#262936';
        ctx.fillRect(marginX, thumbY, thumbSize, thumbSize);
      }
      ctx.restore();

      const timeStr = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
      ctx.font = `500 19px ${FONT_MONO}`;
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const timeW = ctx.measureText(timeStr).width;
      ctx.fillText(timeStr, W - marginX, thumbY + thumbSize / 2);

      const infoX = marginX + thumbSize + 18;
      const maxInfoW = W - marginX - infoX - timeW - 24;
      ctx.textAlign = 'left';
      ctx.font = `600 23px ${FONT_DISPLAY}`;
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillText(truncate(ctx, state.track.title, maxInfoW), infoX, thumbY + 19);
      ctx.font = `500 18px ${FONT_DISPLAY}`;
      ctx.fillStyle = 'rgba(255,255,255,0.64)';
      ctx.fillText(truncate(ctx, state.track.artist, maxInfoW), infoX, thumbY + 44);

      // Lyrics stage driven by exact same Spring physics & RefreshedSweep math as SyncedLyricsList
      const structured = this.structured!;
      const layout = this.ensureLayout(ctx, state.track.id, state.showRomanization, maxTextW);
      const effectiveTime =
        state.currentTime + DEFAULT_LYRIC_LEAD_SEC - structured.offsetMs / 1000;
      const activeState = resolveActiveLyricState(structured, effectiveTime);

      const stageTop = 108;
      const stageBottom = H - 22;
      const stageMidY = stageTop + (stageBottom - stageTop) * 0.48;

      const targetY = activeState.isInterlude
        ? layout.interludeAnchorY.get(activeState.activeLineIndex) ?? 0
        : layout.blocks[Math.max(0, activeState.activeLineIndex)]?.centerY ?? 0;

      const trackKey = `${state.track.id}|${structured.lines.length}|${state.showRomanization ? 1 : 0}`;
      const dt =
        this.lastNowMs > 0
          ? Clamp((state.nowMs - this.lastNowMs) / 1000, 0.004, 0.05)
          : 0.016;
      this.lastNowMs = state.nowMs;

      let cameraY: number;
      if (!this.scrollReady || this.scrollTrackKey !== trackKey) {
        this.scrollSpring.SetGoal(targetY, true);
        this.scrollTrackKey = trackKey;
        this.scrollReady = true;
        cameraY = targetY;
      } else {
        this.scrollSpring.SetGoal(targetY);
        cameraY = this.scrollSpring.Step(dt);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, stageTop, W, stageBottom - stageTop);
      ctx.clip();

      for (let i = 0; i < layout.blocks.length; i++) {
        const block = layout.blocks[i];
        const drawCenterY = stageMidY + (block.centerY - cameraY);
        const topY = drawCenterY - block.totalHeight / 2;
        if (topY + block.totalHeight < stageTop - 40 || topY > stageBottom + 40) continue;

        const distPx = Math.abs(block.centerY - cameraY);
        const fadeTop = Clamp((drawCenterY - stageTop) / 72, 0, 1);
        const fadeBottom = Clamp((stageBottom - drawCenterY) / 72, 0, 1);
        const isActive = !activeState.isInterlude && i === activeState.activeLineIndex;
        const baseAlpha = isActive ? 1 : Clamp(0.55 - distPx / 520, 0.16, 0.48);

        ctx.save();
        ctx.globalAlpha = baseAlpha * Math.min(fadeTop, fadeBottom);
        for (const row of block.rows) {
          const isTrackActive = row.kind === 'bg' ? activeState.isBgTrackActive : activeState.isMainTrackActive;
          this.drawSweptRow(ctx, row, marginX, topY + row.yOffset, effectiveTime, isActive, isTrackActive);
        }
        ctx.restore();
      }

      if (activeState.isInterlude) {
        const anchorY = layout.interludeAnchorY.get(activeState.activeLineIndex) ?? 0;
        const dotY = stageMidY + (anchorY - cameraY);
        const pulse = state.nowMs / 1000;
        for (let d = 0; d < LYRIC_VISUAL_SPEC.dotCount; d++) {
          const wave = 0.5 + 0.5 * Math.sin(pulse * 4.4 - d * 0.9);
          ctx.save();
          ctx.globalAlpha = 0.28 + wave * 0.68;
          ctx.fillStyle = lyricInkRgba(LYRIC_VISUAL_SPEC.alpha.lit);
          ctx.beginPath();
          ctx.arc(marginX + 12 + d * 26, dotY, 6 + wave * 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.restore();
    }

    // Hairline bottom progress bar
    const barH = 5;
    const barY = H - barH;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(0, barY, W, barH);
    const ratio = state.duration > 0 ? Clamp(state.currentTime / state.duration, 0, 1) : 0;
    if (ratio > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillRect(0, barY, W * ratio, barH);
    }
  }
}
