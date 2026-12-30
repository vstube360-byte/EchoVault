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
  maxLiftPx: number;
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
      maxLiftPx: 0,
      maxScaleDelta: 0,
      settleWindowSec: 0,
      waveStagger: 0,
    };
  }

  const durFactor = Math.min(1.4, Math.max(0.75, wordDur / 0.72));
  const baseLift = isPrimaryMain ? (compact ? 1.8 : 3.6) : compact ? 1.0 : 2.1;
  const baseScale = isPrimaryMain ? (compact ? 0.036 : 0.065) : compact ? 0.02 : 0.036;

  return {
    isLongHeld: true,
    maxLiftPx: baseLift * durFactor,
    maxScaleDelta: baseScale * Math.min(1.25, 0.65 + durFactor * 0.35),
    settleWindowSec: Math.min(0.24, Math.max(0.1, wordDur * 0.28)),
    waveStagger: wordDur > 0.9 ? 0.62 : 0.52,
  };
}

/**
 * Computes `background-position` X percentage for a static `background-size: 300% 100%`
 * gradient (100% = fully dim, 0% = fully lit).
 */
export function getSpicyGradientPosPct(progress: number): number {
  return +((1 - clamp01(progress)) * 100).toFixed(2);
}
