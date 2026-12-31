/**
 * Single source of truth for how lyrics look everywhere in EchoVault:
 * - SyncedLyricsList (main LyricsView, NowPlaying, Fullscreen, Visualizer, Document PiP, Floating Miniplayer)
 * - MiniPlayer live lyrics strip
 * - iOS Video PiP canvas renderer
 * - Lock-screen MediaSession artwork lyrics card
 */

export const LYRIC_VISUAL_SPEC = {
  fontDisplay: '"Outfit", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif',
  fontRoman: '"Plus Jakarta Sans", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
  weightMain: 700,
  weightBg: 600,
  weightRoman: 500,
  letterSpacingEm: -0.018,
  romanLetterSpacingEm: 0.008,
  lineHeightMain: 1.32,
  lineHeightRoman: 1.38,
  inkRgbDark: '255, 255, 255',
  alpha: {
    lit: 0.96,
    unlit: 0.22,
    lineSweepUnlit: 0.44,
    inactiveLine: 0.72,
    dist1: 0.62,
    dist2: 0.46,
    dist3: 0.32,
    distFar: 0.22,
    wordUpcoming: 0.34,
    bgLit: 0.6,
    bgUnlit: 0.2,
    romLit: 0.82,
    romUnlit: 0.26,
    romInactive: 0.68,
    bgRomLit: 0.64,
    bgRomUnlit: 0.2,
  },
  dotCount: 3,
} as const;

export function lyricInkRgba(alpha: number, rgb: string = LYRIC_VISUAL_SPEC.inkRgbDark): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb}, ${clamped})`;
}
