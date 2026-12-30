/**
 * Direct-DOM Spicy Lyrics-style animation helpers for EchoVault.
 *
 * Bridges legacy compact/MiniPlayer helpers to the ported Spikerko/spicy-lyrics
 * Bloom Renderer modules under `./spicy/`.
 */

export {
  IsLetterCapable,
  MinLetterCapableDuration,
  RefreshedMaxLetters,
  RefreshedMinLetters,
} from './spicy/Animator/Shared';
export { cubicBezier } from './spicy/Animator/CubicBezier';
export { Spring } from './spicy/Spring';
export { Lyrics } from './spicy/Animator/Main';
export {
  RefreshedEmphasis,
  RefreshedLift,
  RefreshedSweep,
  clearSpicyAnimatorCaches,
  findActiveElement,
  setBlurringLastLine,
} from './spicy/Animator/Lyrics/LyricsAnimator';
export {
  ClearLyricsContentArrays,
  LyricsObject,
  bindRenderedLinesToLyricsObject,
} from './spicy/lyrics';

export const LONG_WORD_CHAR_THRESHOLD_SEC = 0.55;

export interface SpicyWordPhysics {
  isLongHeld: boolean;
  /** Normalized slowness intensity (0 for fast words, ramping smoothly past 1 for very long held notes). */
  slowIntensity: number;
  maxLiftPx: number;
  /** Vertical up-and-down wave bob amplitude in px for active sustained characters. */
  bobPx: number;
  maxScaleDelta: number;
  settleWindowSec: number;
  waveStagger: number;
}

export function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

export function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

/**
 * Organic spring-like curve from normalized progress [0..1]
 * (0 at start, peaks smoothly, settles softly to 0).
 * Purely timestamp-driven so pause, resume, and seek stay locked to playback.
 */
export function springEnvelope(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  return Math.max(0, Math.sin(Math.pow(p, 0.72) * Math.PI));
}

export function getSpicyWordPhysics(
  wordDur: number,
  isPrimaryMain: boolean,
  compact: boolean
): SpicyWordPhysics {
  const isLongHeld = wordDur >= LONG_WORD_CHAR_THRESHOLD_SEC;
  if (!isLongHeld) {
    return {
      isLongHeld: false,
      slowIntensity: 0,
      maxLiftPx: 0,
      bobPx: 0,
      maxScaleDelta: 0,
      settleWindowSec: 0,
      waveStagger: 0,
    };
  }

  // Smooth continuous ramp starting right at 0 so moderately slow words move gently
  // and very slow/sustained notes rise and ripple noticeably more.
  const rawSlow = Math.min(1.3, Math.max(0, (wordDur - LONG_WORD_CHAR_THRESHOLD_SEC) / 2.25));
  const slowIntensity = Math.pow(rawSlow, 0.8);

  const fullLift = isPrimaryMain ? (compact ? 4.4 : 9.0) : compact ? 2.6 : 5.0;
  const fullScale = isPrimaryMain ? (compact ? 0.055 : 0.11) : compact ? 0.032 : 0.062;
  const fullBob = isPrimaryMain ? (compact ? 0.9 : 2.2) : compact ? 0.5 : 1.1;

  return {
    isLongHeld: true,
    slowIntensity,
    maxLiftPx: fullLift * slowIntensity,
    bobPx: fullBob * Math.max(0, slowIntensity - 0.12),
    maxScaleDelta: fullScale * slowIntensity,
    settleWindowSec: Math.min(0.36, 0.1 + slowIntensity * 0.22),
    waveStagger: Math.min(0.72, 0.38 + slowIntensity * 0.28),
  };
}

/**
 * Computes `background-position` X percentage for a static `background-size: 300% 100%`
 * gradient (100% = fully dim, 0% = fully lit).
 */
export function getSpicyGradientPosPct(progress: number): number {
  return +((1 - clamp01(progress)) * 100).toFixed(2);
}
