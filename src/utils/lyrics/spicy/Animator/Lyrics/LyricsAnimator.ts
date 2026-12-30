// Port of https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/Animator/Lyrics/LyricsAnimator.ts
// Implements the authentic Spicy Lyrics Bloom Renderer engine:
// - Unified row-wide fixed-em fade sweep (RefreshedSweep) via --SLM_GradientPosition
// - Stiff analytical lift spring (RefreshedLift) on every word and split letter
// - Letter-by-letter swell + horizontal neighbor push + glow (RefreshedEmphasis / getRefreshedFlame)
// - Breathing musical interlude dots (RefreshedDots / dotBreath)
// - Distance-based soft GPU blur (--BlurAmount) on inactive lines

import {
  defaultLyricsStore,
  isBloomRenderer,
  LyricsStore,
  SplitLetterItem,
  SyllableLead,
} from '../../lyrics';
import { cubicBezier } from '../CubicBezier';
import { BlurMultiplier, preHiddenDotLineMs, timeOffset } from '../Shared';

export const Clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

function getElementState(
  currentTime: number,
  startTime: number,
  endTime: number
): 'NotSung' | 'Active' | 'Sung' {
  if (currentTime < startTime) return 'NotSung';
  if (currentTime >= endTime) return 'Sung';
  return 'Active';
}

// ============================================================
// RefreshedEmphasis (Bloom letter-by-letter flame wave)
// ============================================================
export const RefreshedEmphasis = {
  Scale: 0.16,
  FromMs: 900,
  ToMs: 2000,
  Stagger: 0.36,
  MaxStaggerMs: 360,
  MaxPhaseMs: 3000,
  GlowAlpha: 0.62,
  BlurEm: 0.21,
  BlurPx: 1.5,
};

// Buoyant, barely underdamped lift spring (in em)
export const RefreshedLift = {
  Em: 0.072,
  Omega: 5.8,
  Damping: 0.78,
};

const emphasisEase = cubicBezier(0.22, 1, 0.36, 1);

let _cachedReducedMotion: boolean | null = null;
const _reducedMotion = (): boolean => {
  if (_cachedReducedMotion !== null) return _cachedReducedMotion;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    _cachedReducedMotion = false;
    return false;
  }
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  _cachedReducedMotion = mq.matches;
  const onChange = (e: MediaQueryListEvent) => {
    _cachedReducedMotion = e.matches;
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  }
  return _cachedReducedMotion;
};

type RefreshedWaveStrength = { Duration: number };

function getRefreshedWaveStrength(duration: number): RefreshedWaveStrength {
  return { Duration: Math.max(1, duration) };
}

function getRefreshedLift(elapsed: number): number {
  if (elapsed <= 0) return 0;
  const { Omega: w, Damping: z } = RefreshedLift;
  const t = elapsed / 1000;
  const decay = Math.exp(-z * w * t);
  if (decay < 1e-4) return 1;
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - decay * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

function getRefreshedFloat(startTime: number, position: number): number {
  return getRefreshedLift(position - startTime);
}

export const SLOW_WORD_MOTION_THRESHOLD_MS = 550;

/**
 * Maps word duration (ms) to a smooth motion multiplier:
 * - Fast words (< 550ms) return 0 so characters stay completely still.
 * - Slow/held words ramp continuously (up to ~1.35 for very long notes)
 *   so how slow a word is sung directly drives its vertical travel, bob, scale, and glow.
 */
export function getSlowWordMotionFactor(durationMs: number): number {
  if (durationMs < SLOW_WORD_MOTION_THRESHOLD_MS) return 0;
  const norm = Clamp((durationMs - SLOW_WORD_MOTION_THRESHOLD_MS) / 2250, 0, 1.35);
  return Math.pow(norm, 0.82);
}

const refreshedLiftOffset = (lift: number, slowFactor = 1) =>
  slowFactor <= 0 ? 0 : -RefreshedLift.Em * (0.45 + 1.65 * slowFactor) * lift;

function getWordBloomEnvelope(startTime: number, endTime: number, position: number): number {
  const dur = Math.max(120, endTime - startTime);
  const elapsed = position - startTime;
  if (elapsed <= 0) return 0;
  // Smooth bell attack across the word followed by soft exponential exhale
  if (elapsed <= dur) {
    const p = Clamp(elapsed / dur, 0, 1);
    return Math.sin(Math.min(1, p * 1.15) * Math.PI * 0.5) * (1 - 0.12 * p);
  }
  const tailMs = Math.min(620, Math.max(260, dur * 0.7));
  const tail = Clamp((elapsed - dur) / tailMs, 0, 1);
  return 0.88 * Math.pow(1 - tail, 2.2);
}

export interface LyricsAnimatorState {
  blurringLastLine: number | null;
  groupFlames: Map<object, RefreshedFlameState>;
  groupFlamesAt: number;
  lineSweeps: WeakMap<HTMLElement, LineSweep>;
  romLineSweeps: WeakMap<HTMLElement, LineSweep>;
  bgRomLineSweeps: WeakMap<HTMLElement, LineSweep>;
  sweepLineSizes: WeakMap<Element, { W: number; H: number }>;
  sweepResize: ResizeObserver | null;
  styleCache: WeakMap<HTMLElement, Map<string, number | string>>;
  styleQueue: Map<HTMLElement, Map<string, string>>;
  letterWidthsEm: WeakMap<HTMLElement, number>;
}

export function createLyricsAnimatorState(): LyricsAnimatorState {
  return {
    blurringLastLine: null,
    groupFlames: new Map(),
    groupFlamesAt: NaN,
    lineSweeps: new WeakMap(),
    romLineSweeps: new WeakMap(),
    bgRomLineSweeps: new WeakMap(),
    sweepLineSizes: new WeakMap(),
    sweepResize: null,
    styleCache: new WeakMap(),
    styleQueue: new Map(),
    letterWidthsEm: new WeakMap(),
  };
}

const defaultAnimatorState: LyricsAnimatorState = createLyricsAnimatorState();
let activeState: LyricsAnimatorState = defaultAnimatorState;

function getLetterWidthsEm(letters: SplitLetterItem[]): number[] {
  const widthsCache = activeState.letterWidthsEm;
  return letters.map((letter) => {
    const el = letter.HTMLElement;
    const cached = widthsCache.get(el);
    if (cached !== undefined) return cached;
    const fontSize = parseFloat(getComputedStyle(el).fontSize) || 16;
    const rawWidth = el.offsetWidth || el.getBoundingClientRect().width;
    const widthEm = rawWidth / fontSize;
    if (widthEm > 0) widthsCache.set(el, widthEm);
    return widthEm;
  });
}

type RefreshedFlameState = {
  Scale: number[];
  X: number[];
  Y: number[];
  Glow: number[];
  Moving: boolean[];
  Rest?: 0 | 1;
};

const restingFlame = (rest: 0 | 1): RefreshedFlameState => ({
  Scale: [],
  X: [],
  Y: [],
  Glow: [],
  Moving: [],
  Rest: rest,
});

const FlameBefore = restingFlame(0);
const FlameAfter = restingFlame(1);

function getRefreshedFlame(
  letters: SplitLetterItem[],
  position: number,
  strength: RefreshedWaveStrength
): RefreshedFlameState {
  const E = RefreshedEmphasis;
  const n = Math.max(1, letters.length);
  const duration = strength.Duration;
  const slowFactor = getSlowWordMotionFactor(duration);
  if (slowFactor <= 0) return FlameBefore;

  const phase = Math.min(duration, E.MaxPhaseMs);
  const stagger = Math.min((E.Stagger * duration) / n, E.MaxStaggerMs);
  const holdMs = (2 * duration) / n;
  const peak = E.Scale * Clamp(slowFactor * 1.25, 0, 1.55);
  const held = emphasisEase(Math.min(1, holdMs / phase));
  const elapsed = position - (letters[0]?.StartTime ?? 0);
  if (elapsed <= 0) return FlameBefore;
  const lastAt = elapsed - (n - 1) * stagger;
  if (lastAt >= holdMs + phase && getRefreshedLift(lastAt) === 1) return FlameAfter;

  const scale: number[] = [];
  const glow: number[] = [];
  const y: number[] = [];
  const moving: boolean[] = [];
  const reduceMotion = _reducedMotion();
  const baseLiftEm = RefreshedLift.Em * (0.45 + 1.65 * slowFactor);
  // Up-and-down wave bob grows noticeably with how slow the word is sung
  const waveAmpEm = !reduceMotion && slowFactor > 0.08 ? 0.042 * slowFactor : 0;
  const vibratoScaleAmp = !reduceMotion && slowFactor > 0.15 ? 0.024 * slowFactor : 0;

  for (let i = 0; i < n; i++) {
    const at = elapsed - i * stagger;
    let amount = 0;
    if (at > 0 && at < holdMs) amount = emphasisEase(Math.min(1, at / phase));
    else if (at >= holdMs) amount = held * (1 - emphasisEase(Math.min(1, (at - holdMs) / phase)));

    const waveOsc =
      waveAmpEm > 0 && at > 40 && at < holdMs + phase * 0.85
        ? Math.sin((at - 40) * 0.0095 + i * 0.65) * amount
        : 0;
    const lift = getRefreshedLift(at);
    scale.push(1 + peak * amount + waveOsc * vibratoScaleAmp);
    glow.push(
      Clamp(
        E.GlowAlpha * (0.5 + 0.65 * slowFactor) * amount + Math.abs(waveOsc) * 0.18 * slowFactor,
        0,
        0.88
      )
    );
    y.push(reduceMotion ? 0 : -baseLiftEm * lift * amount + waveOsc * waveAmpEm);
    moving.push(at < holdMs + phase || lift < 1);
  }

  // Push neighboring letters outward proportionally to slowness-scaled swell
  const maxPushEm = Clamp(0.06 + slowFactor * 0.075, 0.06, 0.14);
  const widths = getLetterWidthsEm(letters);
  const half = scale.map((s, i) => ((s - 1) * (widths[i] ?? 0)) / 2);
  const x: number[] = Array.from({ length: n }, () => 0);
  const middle = n % 2 === 0 ? n / 2 - 0.5 : Math.floor(n / 2);
  const leftStart = Number.isInteger(middle) ? middle - 1 : Math.floor(middle);
  const rightStart = Number.isInteger(middle) ? middle + 1 : Math.ceil(middle);

  for (let i = leftStart; i >= 0; i--) {
    let push = half[i];
    if (i + 1 <= middle) push += half[i + 1];
    if (i + 1 < middle) push += Math.abs(x[i + 1]);
    x[i] = Clamp(-push / 2, -maxPushEm, 0);
  }
  for (let i = rightStart; i < n; i++) {
    let push = half[i];
    if (i - 1 >= middle) push += half[i - 1];
    if (i - 1 > middle) push += Math.abs(x[i - 1]);
    x[i] = Clamp(push / 2, 0, maxPushEm);
  }

  return { Scale: scale, X: x, Y: y, Glow: glow, Moving: moving };
}

const sliceFlame = (flame: RefreshedFlameState, from: number, count: number): RefreshedFlameState =>
  flame.Rest !== undefined
    ? flame
    : {
        Scale: flame.Scale.slice(from, from + count),
        X: flame.X.slice(from, from + count),
        Y: flame.Y.slice(from, from + count),
        Glow: flame.Glow.slice(from, from + count),
        Moving: flame.Moving.slice(from, from + count),
      };

function getWordFlame(word: SyllableLead, position: number): RefreshedFlameState {
  const group = word.FlameGroup;
  if (!group) {
    return getRefreshedFlame(
      word.Letters!,
      position,
      getRefreshedWaveStrength(word.EndTime - word.StartTime)
    );
  }
  if (position !== activeState.groupFlamesAt) {
    activeState.groupFlames = new Map();
    activeState.groupFlamesAt = position;
  }
  let flame = activeState.groupFlames.get(group);
  if (!flame) {
    flame = getRefreshedFlame(
      group.Letters,
      position,
      getRefreshedWaveStrength(group.EndTime - group.StartTime)
    );
    activeState.groupFlames.set(group, flame);
  }
  return sliceFlame(flame, word.FlameOffset ?? 0, word.Letters?.length ?? 0);
}

// ============================================================
// RefreshedSweep (unified line-wide fixed-em soft gradient edge)
// ============================================================
export const RefreshedSweep = {
  FadeEm: 0.882,
  Reach: {
    RowEnd: 1,
    Short: 0.5,
    Word: 0.25,
    ShortSplit: 0.25,
    Split: 0.12,
  },
  RushMs: 500,
};

type SweepSpan = {
  X: number;
  W: number;
  LetterX: number[] | null;
  LetterW: number[] | null;
  Reach: number;
  RowStart: boolean;
  RowEnd: boolean;
};

type LineSweep = {
  Spans: Array<SweepSpan | null>;
  Fade: number;
  Edges: number[];
};

function getSweepReach(word: SyllableLead, rowEnd: boolean): number {
  const R = RefreshedSweep.Reach;
  const letters =
    word.WordLetters ?? word.Letters?.length ?? (word.HTMLElement.textContent ?? '').trim().length;
  if (word.LetterGroup) return letters <= 2 ? R.ShortSplit : R.Split;
  if (rowEnd) return R.RowEnd;
  return letters <= 2 ? R.Short : R.Word;
}

function getLineSweep(
  lineEl: HTMLElement,
  words: SyllableLead[],
  cache: WeakMap<HTMLElement, LineSweep> = activeState.lineSweeps
): LineSweep | null {
  const existing = cache.get(lineEl);
  if (existing && existing.Spans.length === words.length) return existing;

  const fontPx = parseFloat(getComputedStyle(lineEl).fontSize) || 0;
  const spans: Array<SweepSpan | null> = [];
  const centerYs: number[] = [];
  let x = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word.Dot || word.BGWord) {
      spans.push(null);
      centerYs.push(0);
      continue;
    }
    const el = word.HTMLElement;
    const width = el.offsetWidth;
    if (width <= 0) {
      spans.push(null);
      centerYs.push(0);
      continue;
    }
    const centerY = el.offsetTop + el.offsetHeight * 0.5;
    centerYs.push(centerY);

    let letterX: number[] | null = null;
    let letterW: number[] | null = null;
    if (word.LetterGroup && word.Letters && word.Letters.length > 0) {
      letterX = [];
      letterW = [];
      let lx = 0;
      for (let k = 0; k < word.Letters.length; k++) {
        const lw = Math.max(1, word.Letters[k].HTMLElement.offsetWidth);
        letterX.push(lx);
        letterW.push(lw);
        lx += lw;
      }
    }

    spans.push({
      X: x,
      W: width,
      LetterX: letterX,
      LetterW: letterW,
      Reach: 0,
      RowStart: false,
      RowEnd: false,
    });
    x += width;
  }

  if (x <= 0 || fontPx <= 0) return null;

  const rowThreshold = Math.max(10, fontPx * 0.45);
  let prev = -1;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (!span) continue;
    if (prev < 0 || Math.abs(centerYs[i] - centerYs[prev]) > rowThreshold) {
      span.RowStart = true;
      if (prev >= 0) spans[prev]!.RowEnd = true;
    }
    prev = i;
  }
  if (prev >= 0) spans[prev]!.RowEnd = true;

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (span) span.Reach = getSweepReach(words[i], span.RowEnd);
  }

  const sweep: LineSweep = {
    Spans: spans,
    Fade: fontPx * RefreshedSweep.FadeEm,
    Edges: Array.from({ length: words.length }, () => -Infinity),
  };

  cache.set(lineEl, sweep);
  if (typeof ResizeObserver !== 'undefined') {
    const state = activeState;
    state.sweepResize ??= new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        const prevSize = state.sweepLineSizes.get(entry.target);
        if (prevSize !== undefined && (prevSize.W !== width || prevSize.H !== height)) {
          const targetEl = entry.target as HTMLElement;
          state.lineSweeps.delete(targetEl);
          state.romLineSweeps.delete(targetEl);
          state.bgRomLineSweeps.delete(targetEl);
          const letters = targetEl.querySelectorAll<HTMLElement>('[data-sl-letter="1"]');
          for (let i = 0; i < letters.length; i++) {
            state.letterWidthsEm.delete(letters[i]);
          }
        }
        state.sweepLineSizes.set(entry.target, { W: width, H: height });
      }
    });
    state.sweepResize.observe(lineEl);
  }

  return sweep;
}

function dropLineSweep(lineEl: HTMLElement): void {
  const state = activeState;
  const removedMain = state.lineSweeps.delete(lineEl);
  const removedRom = state.romLineSweeps.delete(lineEl);
  const removedBgRom = state.bgRomLineSweeps.delete(lineEl);
  if (!removedMain && !removedRom && !removedBgRom) return;
  state.sweepLineSizes.delete(lineEl);
  state.sweepResize?.unobserve(lineEl);
}

function getPacedShare(word: SyllableLead, span: SweepSpan, position: number): number | null {
  const letters = word.Letters;
  const { LetterX: lx, LetterW: lw } = span;
  if (!letters?.length || !lx || !lw || letters.length !== lx.length) return null;
  const width = lx[lx.length - 1] + lw[lw.length - 1];
  if (width <= 0) return null;
  let x = 0;
  for (let j = 0; j < letters.length; j++) {
    const letter = letters[j];
    if (position < letter.StartTime) break;
    const length = letter.EndTime - letter.StartTime;
    const filled = length > 0 ? Math.min(1, (position - letter.StartTime) / length) : 1;
    x = lx[j] + lw[j] * filled;
    if (filled < 1) break;
  }
  return Math.min(1, x / width);
}

function updateLineSweep(sweep: LineSweep, words: SyllableLead[], position: number): void {
  const { Spans: spans, Edges: edges } = sweep;
  const half = sweep.Fade / 2;

  let reached = -Infinity;
  let carried = -Infinity;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (!span) continue;
    const word = words[i];
    const start = span.X - half;
    const from = span.RowStart ? start : Math.max(start, carried);
    const to = Math.max(from, span.X + span.W + sweep.Fade * span.Reach - half);
    carried = to;
    let at = -Infinity;
    if (position >= word.EndTime) {
      at = to;
      const lit = span.X + span.W + half;
      if (span.RowEnd && to < lit) {
        at = to + (lit - to) * Math.min(1, (position - word.EndTime) / RefreshedSweep.RushMs);
      }
    } else if (position > word.StartTime) {
      const paced = word.Paced ? getPacedShare(word, span, position) : null;
      const share = paced ?? (position - word.StartTime) / Math.max(1, word.EndTime - word.StartTime);
      at = from + (to - from) * share;
    }
    edges[i] = at;
    if (at > reached) reached = at;
  }

  let before = -Infinity;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (!span) continue;
    if (span.RowStart) before = -Infinity;
    const word = words[i];
    const at = edges[i];
    if (position >= word.EndTime) edges[i] = reached;
    else if (position <= word.StartTime) edges[i] = before;
    if (at > before) before = at;
  }
}

function getSweepGradientPosition(edge: number, x: number, width: number, fade: number): number {
  if (edge === -Infinity) return -50;
  const rest = (width + fade / 2 - (edge - x)) / (width + fade);
  return Clamp(100 - 150 * rest, -50, 100);
}

function getSweepLetterPosition(
  sweep: LineSweep,
  wordIndex: number,
  letterIndex: number
): number | null {
  const span = sweep.Spans[wordIndex];
  if (!span?.LetterX || !span.LetterW || letterIndex >= span.LetterX.length) return null;
  return getSweepGradientPosition(
    sweep.Edges[wordIndex],
    span.X + span.LetterX[letterIndex],
    span.LetterW[letterIndex],
    sweep.Fade
  );
}

const LetterTone = { Unlit: 0.18, Lit: 0.94 };

function setLetterLit(letter: SplitLetterItem, gradient: number): void {
  const lit = Clamp((gradient + 50) / 150, 0, 1);
  const tone = LetterTone.Unlit + (LetterTone.Lit - LetterTone.Unlit) * lit;
  setStyleIfChanged(letter.HTMLElement, '--SLR_LetterLit', tone.toFixed(3), 0.005);
}

// ============================================================
// RefreshedDots (breathing musical interlude dots)
// ============================================================
const RefreshedDots = {
  Dim: 0.18,
  Lit: 0.94,
  EnterMs: 750,
  EnterStaggerMs: 50,
  BreathMs: 4000,
  BreathScale: 0.2,
  ExitGrowMs: 750,
  ExitShrinkMs: 250,
  ExitScale: 0.5,
};

const dotFillEase = cubicBezier(0, 0.25, 1, 0.58);
const dotExitEase = cubicBezier(0.25, 0, 1, 0.2);
const dotBreathEase = cubicBezier(0.5, 0.02, 0.42, 0.98);

function dotBreath(x: number): number {
  const extra = RefreshedDots.BreathScale;
  return x < 0.5
    ? 1 + extra * dotBreathEase(x * 2)
    : 1 + extra - extra * dotBreathEase((x - 0.5) * 2);
}

function animateRefreshedDot(
  line: { StartTime: number; EndTime: number },
  dot: { HTMLElement: HTMLElement; StartTime: number; EndTime: number },
  index: number,
  position: number
): void {
  const D = RefreshedDots;
  const el = dot.HTMLElement;
  const group = el.parentElement;
  const count = Math.max(1, group?.children.length ?? 3);
  const elapsed = position - line.StartTime;
  const exitAt = Math.max(0, line.EndTime - line.StartTime - preHiddenDotLineMs - D.ExitGrowMs);
  const share = (exitAt + D.ExitGrowMs) / count;

  let fill: number;
  if (index < count - 1) {
    fill = dotFillEase(Clamp((elapsed - index * share) / share, 0, 1));
  } else {
    const from = index * share;
    const room = Math.max(1, exitAt - from);
    const reached = Math.min(1, room / share);
    fill =
      elapsed < exitAt
        ? reached * dotFillEase(Clamp((elapsed - from) / room, 0, 1))
        : reached + (1 - reached) * Clamp((elapsed - exitAt) / D.ExitGrowMs, 0, 1);
  }
  const enter = Clamp((elapsed - index * D.EnterStaggerMs) / D.EnterMs, 0, 1) ** 2;
  const opacity = (D.Dim + (D.Lit - D.Dim) * fill) * enter;
  const glow = Clamp(fill * enter * 0.85, 0, 0.85);
  const reduceMotion = _reducedMotion();
  const waveY = reduceMotion ? 0 : -Math.sin(fill * Math.PI) * 0.18 - Math.sin(elapsed * 0.004 + index * 1.1) * 0.06 * enter;
  const dotScale = 0.88 + 0.18 * fill;
  setStyleIfChanged(el, 'opacity', `${opacity.toFixed(3)}`, 0.004, opacity);
  setStyleIfChanged(el, '--dot-glow', `${glow.toFixed(3)}`, 0.01, glow);
  setStyleIfChanged(
    el,
    'transform',
    `translate3d(0, ${waveY.toFixed(3)}rem, 0) scale(${dotScale.toFixed(3)})`
  );

  if (index !== 0 || !group) return;
  const breathScale = (at: number) => {
    const cycles = Math.floor(exitAt / D.BreathMs);
    if (cycles < 1) return 1;
    const length = exitAt / cycles;
    return dotBreath((Clamp(at, 0, exitAt) % length) / length);
  };

  let scale: number;
  let groupOpacity = 1;
  if (elapsed < exitAt) {
    scale = breathScale(elapsed);
  } else if (elapsed < exitAt + D.ExitGrowMs) {
    const from = breathScale(exitAt);
    const top = 1 + D.BreathScale;
    scale = from + (top - from) * emphasisEase((elapsed - exitAt) / D.ExitGrowMs);
  } else {
    const x = dotExitEase(Clamp((elapsed - exitAt - D.ExitGrowMs) / D.ExitShrinkMs, 0, 1));
    scale = 1 + D.BreathScale + (D.ExitScale - 1 - D.BreathScale) * x;
    groupOpacity = 1 - x;
  }

  setStyleIfChanged(group, 'transform', `scale(${scale.toFixed(4)})`, 0.001, scale);
  setStyleIfChanged(group, 'opacity', `${groupOpacity.toFixed(3)}`, 0.004, groupOpacity);
}

// ============================================================
// Batched style cache (zero layout thrash)
// ============================================================
function queueStyle(el: HTMLElement, prop: string, value: string): void {
  let pending = activeState.styleQueue.get(el);
  if (!pending) {
    pending = new Map();
    activeState.styleQueue.set(el, pending);
  }
  pending.set(prop, value);
}

function setStyleIfChanged(
  el: HTMLElement,
  prop: string,
  value: string,
  epsilon = 0.0005,
  numeric?: number
): void {
  let cache = activeState.styleCache.get(el);
  if (!cache) {
    cache = new Map();
    activeState.styleCache.set(el, cache);
  }
  const prev = cache.get(prop);
  if (typeof numeric === 'number' && typeof prev === 'number') {
    if (Math.abs(numeric - prev) < epsilon) return;
    cache.set(prop, numeric);
  } else {
    if (prev === value) return;
    cache.set(prop, value);
  }
  queueStyle(el, prop, value);
}

function flushStyleBatch(): void {
  const queue = activeState.styleQueue;
  if (queue.size === 0) return;
  for (const [el, props] of queue) {
    for (const [prop, value] of props) {
      el.style.setProperty(prop, value);
    }
  }
  queue.clear();
}

function setClass(el: HTMLElement, cls: string, on: boolean): boolean {
  const has = el.classList.contains(cls);
  if (has === on) return false;
  el.classList.toggle(cls, on);
  return true;
}

function stepRefreshedLetter(
  letter: SplitLetterItem,
  index: number,
  flame: RefreshedFlameState,
  liftScale = 1
): boolean {
  const E = RefreshedEmphasis;
  const scale = flame.Scale[index] ?? 1;
  const x = flame.X[index] ?? 0;
  const y = (flame.Y[index] ?? 0) * liftScale;
  const glow = flame.Glow[index] ?? 0;
  const moving = flame.Moving[index] ?? false;

  const tx = x.toFixed(4);
  const ty = y.toFixed(4);
  const still = (x === 0 && y === 0) || (!moving && Number(tx) === 0 && Number(ty) === 0);

  setStyleIfChanged(
    letter.HTMLElement,
    'transform',
    still ? 'none' : `translate3d(${tx}em, ${ty}em, 0)`
  );
  setStyleIfChanged(letter.HTMLElement, 'scale', `${scale.toFixed(4)}`, moving ? 0.0005 : 0, scale);
  setStyleIfChanged(
    letter.HTMLElement,
    '--text-shadow-blur-radius',
    `calc(${E.BlurEm}em + ${E.BlurPx}px)`
  );
  setStyleIfChanged(
    letter.HTMLElement,
    '--text-shadow-opacity',
    `${(glow * 100).toFixed(1)}%`,
    moving ? 0.5 : 0,
    glow * 100
  );

  return moving;
}

function resetWordToRest(word: SyllableLead, gradient: number): void {
  if (word.LetterGroup && word.Letters) {
    for (let k = 0; k < word.Letters.length; k++) {
      const l = word.Letters[k];
      setStyleIfChanged(l.HTMLElement, '--SLM_GradientPosition', `${gradient.toFixed(2)}%`, 0.25, gradient);
      setLetterLit(l, gradient);
      setStyleIfChanged(l.HTMLElement, 'transform', 'none');
      setStyleIfChanged(l.HTMLElement, 'scale', '1', 0, 1);
      setStyleIfChanged(l.HTMLElement, '--text-shadow-opacity', '0%', 0, 0);
    }
  } else {
    setStyleIfChanged(word.HTMLElement, '--SLM_GradientPosition', `${gradient.toFixed(2)}%`, 0.25, gradient);
    setStyleIfChanged(word.HTMLElement, 'transform', 'none');
    setStyleIfChanged(word.HTMLElement, 'scale', '1', 0, 1);
    setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', '0', 0, 0);
  }
}

function animateRomWords(
  lineEl: HTMLElement,
  words: SyllableLead[] | undefined,
  cache: WeakMap<HTMLElement, LineSweep>,
  position: number,
  liftScale = 1
): void {
  if (!words || words.length === 0) return;
  const sweep = getLineSweep(lineEl, words, cache);
  if (sweep) updateLineSweep(sweep, words, position);
  const reduceMotion = _reducedMotion();

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const el = word.HTMLElement;
    const wordState = getElementState(position, word.StartTime, word.EndTime);
    const grad =
      sweep && sweep.Spans[i]
        ? getSweepGradientPosition(
            sweep.Edges[i],
            sweep.Spans[i]!.X,
            sweep.Spans[i]!.W,
            sweep.Fade
          )
        : wordState === 'Sung'
          ? 100
          : wordState === 'NotSung'
            ? -50
            : -50 +
              150 *
                Clamp(
                  (position - word.StartTime) / Math.max(1, word.EndTime - word.StartTime),
                  0,
                  1
                );

    setStyleIfChanged(el, '--SLM_GradientPosition', `${grad.toFixed(2)}%`, 0.3, grad);

    const wordDur = Math.max(1, word.EndTime - word.StartTime);
    const slowFactor = getSlowWordMotionFactor(wordDur);
    if (slowFactor <= 0 || reduceMotion) {
      setStyleIfChanged(el, 'transform', 'none');
      setStyleIfChanged(el, 'scale', '1', 0, 1);
      setStyleIfChanged(el, '--word-glow-opacity', '0', 0, 0);
    } else {
      const lift = getRefreshedFloat(word.StartTime, position);
      const bloom = getWordBloomEnvelope(word.StartTime, word.EndTime, position) * liftScale;
      const elapsed = position - word.StartTime;
      const bob = elapsed > 40 ? Math.sin((elapsed - 40) * 0.009 + i * 0.7) * 0.024 * slowFactor * bloom : 0;
      const ty = (-0.068 * slowFactor * lift + bob) * liftScale;
      const scale = 1 + (word.BGWord ? 0.048 : 0.082) * slowFactor * bloom;
      const glow = Clamp(bloom * slowFactor * (word.BGWord ? 0.34 : 0.48), 0, 0.56);

      setStyleIfChanged(
        el,
        'transform',
        Math.abs(ty) < 0.0005 ? 'none' : `translate3d(0, ${ty.toFixed(4)}em, 0)`
      );
      setStyleIfChanged(el, 'scale', `${scale.toFixed(4)}`, 0.0008, scale);
      setStyleIfChanged(el, '--word-glow-opacity', `${glow.toFixed(3)}`, 0.008, glow);
    }
  }
}

function resetRomWords(words: SyllableLead[] | undefined, gradient: number): void {
  if (!words || words.length === 0) return;
  for (let i = 0; i < words.length; i++) {
    const el = words[i].HTMLElement;
    setStyleIfChanged(el, '--SLM_GradientPosition', `${gradient.toFixed(2)}%`, 0.25, gradient);
    setStyleIfChanged(el, 'transform', 'none');
    setStyleIfChanged(el, 'scale', '1', 0, 1);
    setStyleIfChanged(el, '--word-glow-opacity', '0', 0, 0);
  }
}

export let Blurring_LastLine: number | null = null;

export function setBlurringLastLine(
  c: number | null,
  state: LyricsAnimatorState = defaultAnimatorState
): void {
  state.blurringLastLine = c;
  if (state === defaultAnimatorState) Blurring_LastLine = c;
}

export function clearSpicyAnimatorCaches(state: LyricsAnimatorState = defaultAnimatorState): void {
  state.blurringLastLine = null;
  if (state === defaultAnimatorState) Blurring_LastLine = null;
  state.styleQueue.clear();
  state.groupFlames.clear();
  state.groupFlamesAt = NaN;
  state.sweepResize?.disconnect();
  state.sweepResize = null;
}

const _DIST_CLASSES = ['sl-dist-1', 'sl-dist-2', 'sl-dist-3', 'sl-dist-far'] as const;

function applyBlur(
  arr: Array<{ HTMLElement: HTMLElement; StartTime: number; EndTime: number }>,
  activeIndex: number,
  _blurMultiplierValue: number,
  processedPosition: number
): void {
  if (!arr[activeIndex]) return;

  for (let i = 0; i < arr.length; i++) {
    const el = arr[i].HTMLElement;
    if (!el.isConnected) continue;
    const state = getElementState(processedPosition, arr[i].StartTime, arr[i].EndTime);
    const distance = state === 'Active' ? 0 : Math.abs(i - activeIndex);
    const targetCls =
      distance === 0
        ? ''
        : distance === 1
          ? 'sl-dist-1'
          : distance === 2
            ? 'sl-dist-2'
            : distance === 3
              ? 'sl-dist-3'
              : 'sl-dist-far';

    for (let c = 0; c < _DIST_CLASSES.length; c++) {
      const cls = _DIST_CLASSES[c];
      const shouldHave = cls === targetCls;
      if (el.classList.contains(cls) !== shouldHave) {
        el.classList.toggle(cls, shouldHave);
      }
    }
  }
}

export function findActiveElement(
  currentTimeMs: number,
  store: LyricsStore = defaultLyricsStore
): [unknown, string] | null {
  const ProcessedPosition = currentTimeMs + timeOffset;
  const type = store.CurrentLyricsType;
  if (!type || type === 'None') return null;

  if (type === 'Syllable') {
    const lines = store.Types.Syllable.Lines;
    for (const line of lines) {
      if (getElementState(ProcessedPosition, line.StartTime, line.EndTime) === 'Active') {
        if (line.DotLine && line.Syllables?.Lead) {
          for (const dot of line.Syllables.Lead) {
            if (getElementState(ProcessedPosition, dot.StartTime, dot.EndTime) === 'Active') {
              return [dot, 'dot'];
            }
          }
        } else if (line.Syllables?.Lead) {
          for (const word of line.Syllables.Lead) {
            if (word.Dot) continue;
            if (getElementState(ProcessedPosition, word.StartTime, word.EndTime) === 'Active') {
              if (word.LetterGroup && word.Letters) {
                for (const letter of word.Letters) {
                  if (
                    getElementState(ProcessedPosition, letter.StartTime, letter.EndTime) === 'Active'
                  ) {
                    return [letter, 'letter'];
                  }
                }
              }
              return [word, word.LetterGroup ? 'letterGroup' : 'word'];
            }
          }
        }
        return [line, 'line'];
      }
    }
  } else if (type === 'Line') {
    const lines = store.Types.Line.Lines;
    for (const line of lines) {
      if (getElementState(ProcessedPosition, line.StartTime, line.EndTime) === 'Active') {
        return [line, 'line'];
      }
    }
  }
  return null;
}

/**
 * Main per-frame Spicy Lyrics Animator driver (expects playback position in milliseconds).
 * Mutates only changed CSS custom properties and transforms in a single flushed batch.
 */
export function Animate(
  positionMs: number,
  store: LyricsStore = defaultLyricsStore,
  state: LyricsAnimatorState = defaultAnimatorState
): number {
  const ProcessedPosition = positionMs + timeOffset - (isBloomRenderer() ? 33.5 : 0);
  const type = store.CurrentLyricsType;
  if (!type || type === 'None' || type === 'Static') {
    return -1;
  }

  const prevState = activeState;
  activeState = state;
  try {
    let focusLineIndex = -1;
    let lastStartedIndex = -1;

    if (type === 'Syllable') {
      const arr = store.Types.Syllable.Lines;

      for (let index = 0; index < arr.length; index++) {
        const line = arr[index];
        if (!line.HTMLElement.isConnected) continue;

        const lineState = getElementState(ProcessedPosition, line.StartTime, line.EndTime);
        if (ProcessedPosition >= line.StartTime) lastStartedIndex = index;
        if (lineState === 'Active') focusLineIndex = index;

        if (lineState === 'Active') {
          if (state.blurringLastLine !== index) {
            applyBlur(arr, index, BlurMultiplier, ProcessedPosition);
            state.blurringLastLine = index;
          }
        setClass(line.HTMLElement, 'Active', true);
        setClass(line.HTMLElement, 'NotSung', false);
        setClass(line.HTMLElement, 'Sung', false);
        setClass(line.HTMLElement, 'Settling', false);
        line.AnimatedState = 'Active';
        line.Settling = false;
        line.SungAt = undefined;

        if (line.DotLine && line.Syllables?.Lead) {
          setClass(
            line.HTMLElement,
            'pre-hidden',
            ProcessedPosition > line.EndTime - preHiddenDotLineMs
          );
          for (let d = 0; d < line.Syllables.Lead.length; d++) {
            animateRefreshedDot(line, line.Syllables.Lead[d], d, ProcessedPosition);
          }
          continue;
        }

        const words = line.Syllables?.Lead;
        if (!words || words.length === 0) continue;

        const sweep = getLineSweep(line.HTMLElement, words);
        if (sweep) updateLineSweep(sweep, words, ProcessedPosition);

        for (let i = 0; i < words.length; i++) {
          const word = words[i];
          if (word.Dot) continue;

          if (word.BGWord) {
            // Secondary background vocal inline track with gentle lift, swell, and soft aura
            const bgDur = Math.max(1, word.EndTime - word.StartTime);
            const bgP = Clamp((ProcessedPosition - word.StartTime) / bgDur, 0, 1);
            const bgGrad = -50 + 150 * bgP;
            setStyleIfChanged(
              word.HTMLElement,
              '--SLM_GradientPosition',
              `${bgGrad.toFixed(2)}%`,
              0.3,
              bgGrad
            );
            const bgSlow = getSlowWordMotionFactor(bgDur);
            if (bgSlow <= 0 || _reducedMotion()) {
              setStyleIfChanged(word.HTMLElement, 'transform', 'none');
              setStyleIfChanged(word.HTMLElement, 'scale', '1', 0, 1);
              setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', '0', 0, 0);
            } else {
              const lift = getRefreshedFloat(word.StartTime, ProcessedPosition);
              const bloom = getWordBloomEnvelope(word.StartTime, word.EndTime, ProcessedPosition);
              const bob =
                ProcessedPosition > word.StartTime + 40
                  ? Math.sin((ProcessedPosition - word.StartTime - 40) * 0.009) * 0.022 * bgSlow * bloom
                  : 0;
              const ty = refreshedLiftOffset(lift, bgSlow) * 0.72 + bob;
              const scale = 1 + 0.058 * bgSlow * bloom;
              const glow = Clamp(bloom * bgSlow * 0.36, 0, 0.45);
              setStyleIfChanged(
                word.HTMLElement,
                'transform',
                Math.abs(ty) < 0.0005 ? 'none' : `translate3d(0, ${ty.toFixed(4)}em, 0)`
              );
              setStyleIfChanged(word.HTMLElement, 'scale', `${scale.toFixed(4)}`, 0.0008, scale);
              setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', `${glow.toFixed(3)}`, 0.008, glow);
            }
            continue;
          }

          const wordState = getElementState(ProcessedPosition, word.StartTime, word.EndTime);
          const grad =
            sweep && sweep.Spans[i]
              ? getSweepGradientPosition(
                  sweep.Edges[i],
                  sweep.Spans[i]!.X,
                  sweep.Spans[i]!.W,
                  sweep.Fade
                )
              : wordState === 'Sung'
                ? 100
                : wordState === 'NotSung'
                  ? -50
                  : -50 + 150 * Clamp((ProcessedPosition - word.StartTime) / Math.max(1, word.EndTime - word.StartTime), 0, 1);

          if (word.LetterGroup && word.Letters) {
            const flame = getWordFlame(word, ProcessedPosition);
            for (let k = 0; k < word.Letters.length; k++) {
              const letter = word.Letters[k];
              const lGrad = (sweep && getSweepLetterPosition(sweep, i, k)) ?? grad;
              setStyleIfChanged(
                letter.HTMLElement,
                '--SLM_GradientPosition',
                `${lGrad.toFixed(2)}%`,
                0.25,
                lGrad
              );
              setLetterLit(letter, lGrad);
              stepRefreshedLetter(letter, k, flame);
            }
          } else {
            setStyleIfChanged(
              word.HTMLElement,
              '--SLM_GradientPosition',
              `${grad.toFixed(2)}%`,
              0.25,
              grad
            );
            const wordDur = Math.max(1, word.EndTime - word.StartTime);
            const slowFactor = getSlowWordMotionFactor(wordDur);
            if (slowFactor <= 0 || _reducedMotion()) {
              setStyleIfChanged(word.HTMLElement, 'transform', 'none');
              setStyleIfChanged(word.HTMLElement, 'scale', '1', 0, 1);
              setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', '0', 0, 0);
            } else {
              const lift = getRefreshedFloat(word.StartTime, ProcessedPosition);
              const bloom = getWordBloomEnvelope(word.StartTime, word.EndTime, ProcessedPosition);
              const bob =
                ProcessedPosition > word.StartTime + 40
                  ? Math.sin((ProcessedPosition - word.StartTime - 40) * 0.0095) * 0.032 * slowFactor * bloom
                  : 0;
              const ty = refreshedLiftOffset(lift, slowFactor) * bloom + bob;
              const peakSwell = Clamp(slowFactor * 0.11, 0, 0.15);
              const scale = 1 + peakSwell * bloom;
              const glow = Clamp(bloom * (0.28 + slowFactor * 0.34), 0, 0.65);
              setStyleIfChanged(
                word.HTMLElement,
                'transform',
                Math.abs(ty) < 0.0005 ? 'none' : `translate3d(0, ${ty.toFixed(4)}em, 0)`
              );
              setStyleIfChanged(word.HTMLElement, 'scale', `${scale.toFixed(4)}`, 0.0008, scale);
              setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', `${glow.toFixed(3)}`, 0.008, glow);
            }
          }
        }

        // Drive synchronized word-level romanized lyrics animations (main & background)
        animateRomWords(line.HTMLElement, line.RomWords, state.romLineSweeps, ProcessedPosition, 1);
        animateRomWords(line.HTMLElement, line.BGRomWords, state.bgRomLineSweeps, ProcessedPosition, 0.85);
      } else if (lineState === 'NotSung') {
        if (line.AnimatedState === 'NotSung') continue;
        setClass(line.HTMLElement, 'NotSung', true);
        setClass(line.HTMLElement, 'Active', false);
        setClass(line.HTMLElement, 'Sung', false);
        setClass(line.HTMLElement, 'Settling', false);
        setClass(line.HTMLElement, 'pre-hidden', false);
        line.AnimatedState = 'NotSung';
        line.Settling = false;
        line.SungAt = undefined;
        dropLineSweep(line.HTMLElement);
        const words = line.Syllables?.Lead;
        if (words && !line.DotLine) {
          for (let i = 0; i < words.length; i++) {
            resetWordToRest(words[i], -50);
          }
        }
        resetRomWords(line.RomWords, -50);
        resetRomWords(line.BGRomWords, -50);
      } else {
        // Sung
        if (line.AnimatedState === 'Sung' && !line.Settling) continue;
        const justFinished = line.AnimatedState === 'Active';
        if (justFinished) {
          line.SungAt = ProcessedPosition;
          line.Settling = !line.DotLine;
        }
        line.AnimatedState = 'Sung';
        setClass(line.HTMLElement, 'Sung', true);
        setClass(line.HTMLElement, 'Active', false);
        setClass(line.HTMLElement, 'NotSung', false);

        if (line.DotLine) {
          setClass(line.HTMLElement, 'pre-hidden', true);
          continue;
        }

        const words = line.Syllables?.Lead;
        if (!words || words.length === 0) continue;

        if (line.Settling) {
          const settleAge = ProcessedPosition - (line.SungAt ?? ProcessedPosition);
          const settleWindowMs = 850;
          const rawLeft = Clamp(1 - settleAge / settleWindowMs, 0, 1);
          const liftLeft = rawLeft * rawLeft * (3 - 2 * rawLeft); // smoothstep exhale
          const sweep = getLineSweep(line.HTMLElement, words);
          if (sweep) updateLineSweep(sweep, words, ProcessedPosition);

          let stillMoving = rawLeft > 0.01;
          for (let i = 0; i < words.length; i++) {
            const word = words[i];
            if (word.Dot) continue;
            if (word.LetterGroup && word.Letters) {
              const flame = getWordFlame(word, ProcessedPosition);
              for (let k = 0; k < word.Letters.length; k++) {
                const l = word.Letters[k];
                const lGrad = (sweep && getSweepLetterPosition(sweep, i, k)) ?? 100;
                setStyleIfChanged(l.HTMLElement, '--SLM_GradientPosition', `${lGrad.toFixed(2)}%`, 0.25, lGrad);
                setLetterLit(l, lGrad);
                if (stepRefreshedLetter(l, k, flame, liftLeft)) {
                  stillMoving = true;
                }
              }
            } else {
              setStyleIfChanged(word.HTMLElement, '--SLM_GradientPosition', '100%', 0, 100);
              const wSlow = getSlowWordMotionFactor(Math.max(1, word.EndTime - word.StartTime));
              if (wSlow <= 0 || _reducedMotion()) {
                setStyleIfChanged(word.HTMLElement, 'transform', 'none');
                setStyleIfChanged(word.HTMLElement, 'scale', '1', 0, 1);
                setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', '0', 0, 0);
              } else {
                const bloom = getWordBloomEnvelope(word.StartTime, word.EndTime, ProcessedPosition) * liftLeft;
                const ty = refreshedLiftOffset(getRefreshedFloat(word.StartTime, ProcessedPosition), wSlow) * bloom;
                const scale = 1 + 0.095 * wSlow * bloom;
                const glow = Clamp(bloom * wSlow * 0.42, 0, 0.5);
                setStyleIfChanged(
                  word.HTMLElement,
                  'transform',
                  Math.abs(ty) < 0.0005 ? 'none' : `translate3d(0, ${ty.toFixed(4)}em, 0)`
                );
                setStyleIfChanged(word.HTMLElement, 'scale', `${scale.toFixed(4)}`, 0.0008, scale);
                setStyleIfChanged(word.HTMLElement, '--word-glow-opacity', `${glow.toFixed(3)}`, 0.008, glow);
              }
            }
          }

          animateRomWords(line.HTMLElement, line.RomWords, state.romLineSweeps, ProcessedPosition, liftLeft);
          animateRomWords(line.HTMLElement, line.BGRomWords, state.bgRomLineSweeps, ProcessedPosition, liftLeft * 0.85);

          if (!stillMoving) {
            line.Settling = false;
            dropLineSweep(line.HTMLElement);
            for (let i = 0; i < words.length; i++) {
              resetWordToRest(words[i], 100);
            }
            resetRomWords(line.RomWords, 100);
            resetRomWords(line.BGRomWords, 100);
          }
          setClass(line.HTMLElement, 'Settling', line.Settling === true);
        } else {
          setClass(line.HTMLElement, 'Settling', false);
        }
      }
    }

    if (state.blurringLastLine === null && (focusLineIndex >= 0 || lastStartedIndex >= 0)) {
      const target = focusLineIndex >= 0 ? focusLineIndex : lastStartedIndex;
      applyBlur(arr, target, BlurMultiplier, ProcessedPosition);
      state.blurringLastLine = target;
    }
  } else if (type === 'Line') {
    const arr = store.Types.Line.Lines;

    for (let index = 0; index < arr.length; index++) {
      const line = arr[index];
      if (!line.HTMLElement.isConnected) continue;

      const lineState = getElementState(ProcessedPosition, line.StartTime, line.EndTime);
      if (ProcessedPosition >= line.StartTime) lastStartedIndex = index;
      if (lineState === 'Active') focusLineIndex = index;

      if (lineState === 'Active') {
        if (state.blurringLastLine !== index) {
          applyBlur(arr, index, BlurMultiplier, ProcessedPosition);
          state.blurringLastLine = index;
        }
        setClass(line.HTMLElement, 'Active', true);
        setClass(line.HTMLElement, 'NotSung', false);
        setClass(line.HTMLElement, 'Sung', false);
        line.AnimatedState = 'Active';

        if (line.DotLine && line.Syllables?.Lead) {
          setClass(
            line.HTMLElement,
            'pre-hidden',
            ProcessedPosition > line.EndTime - preHiddenDotLineMs
          );
          for (let d = 0; d < line.Syllables.Lead.length; d++) {
            animateRefreshedDot(line, line.Syllables.Lead[d], d, ProcessedPosition);
          }
        } else {
          // Smooth luminous progress sweep + subtle glow pulse for line-synced lyrics & romanizations
          const lineDur = Math.max(250, line.EndTime - line.StartTime);
          const p = Clamp((ProcessedPosition - line.StartTime) / lineDur, 0, 1);
          const easedSweep = -20 + 140 * p;
          const glowPulse = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.42;
          setStyleIfChanged(line.HTMLElement, '--SLM_LineProgress', `${easedSweep.toFixed(2)}%`, 0.35, easedSweep);
          setStyleIfChanged(line.HTMLElement, '--SLR_LineGlow', `${glowPulse.toFixed(3)}`, 0.01, glowPulse);
          if (line.RomEl) {
            setStyleIfChanged(line.RomEl, '--SLM_LineProgress', `${easedSweep.toFixed(2)}%`, 0.35, easedSweep);
          }
          if (line.BGRomEl) {
            setStyleIfChanged(line.BGRomEl, '--SLM_LineProgress', `${easedSweep.toFixed(2)}%`, 0.35, easedSweep);
          }
        }
      } else if (lineState === 'NotSung') {
        if (line.AnimatedState === 'NotSung') continue;
        setClass(line.HTMLElement, 'NotSung', true);
        setClass(line.HTMLElement, 'Active', false);
        setClass(line.HTMLElement, 'Sung', false);
        setClass(line.HTMLElement, 'pre-hidden', false);
        setStyleIfChanged(line.HTMLElement, '--SLM_LineProgress', '-20%', 0, -20);
        setStyleIfChanged(line.HTMLElement, '--SLR_LineGlow', '0', 0, 0);
        if (line.RomEl) setStyleIfChanged(line.RomEl, '--SLM_LineProgress', '-20%', 0, -20);
        if (line.BGRomEl) setStyleIfChanged(line.BGRomEl, '--SLM_LineProgress', '-20%', 0, -20);
        line.AnimatedState = 'NotSung';
      } else {
        if (line.AnimatedState === 'Sung') continue;
        setClass(line.HTMLElement, 'Sung', true);
        setClass(line.HTMLElement, 'Active', false);
        setClass(line.HTMLElement, 'NotSung', false);
        if (line.DotLine) setClass(line.HTMLElement, 'pre-hidden', true);
        setStyleIfChanged(line.HTMLElement, '--SLM_LineProgress', '120%', 0, 120);
        setStyleIfChanged(line.HTMLElement, '--SLR_LineGlow', '0', 0, 0);
        if (line.RomEl) setStyleIfChanged(line.RomEl, '--SLM_LineProgress', '120%', 0, 120);
        if (line.BGRomEl) setStyleIfChanged(line.BGRomEl, '--SLM_LineProgress', '120%', 0, 120);
        line.AnimatedState = 'Sung';
      }
    }

    if (state.blurringLastLine === null && (focusLineIndex >= 0 || lastStartedIndex >= 0)) {
      const target = focusLineIndex >= 0 ? focusLineIndex : lastStartedIndex;
      applyBlur(arr, target, BlurMultiplier, ProcessedPosition);
      state.blurringLastLine = target;
    }
  }

    flushStyleBatch();
    return focusLineIndex >= 0 ? focusLineIndex : lastStartedIndex;
  } finally {
    activeState = prevState;
  }
}
