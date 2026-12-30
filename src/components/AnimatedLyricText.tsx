import React, { useEffect, useMemo, useState } from 'react';
import { LyricLine, LyricRecord, LyricWord } from '../types/music';
import { usePlaybackTime } from '../utils/backgroundStore';
import {
  alignRomanizedWords,
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from '../utils/romanize';
import {
  clamp01,
  easeOutCubic,
  getSpicyGradientPosPct,
  getSpicyWordPhysics,
  LONG_WORD_CHAR_THRESHOLD_SEC,
  springEnvelope,
} from '../utils/lyrics/spicyAnimator';

export const DEFAULT_LYRIC_LEAD_SEC = 0.28;
export const ROMANIZE_STORAGE_KEY = 'echovault_romanize_v1';

export function getStoredShowRomanization(): boolean {
  try {
    return localStorage.getItem(ROMANIZE_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setStoredShowRomanization(value: boolean): void {
  try {
    localStorage.setItem(ROMANIZE_STORAGE_KEY, String(value));
  } catch {
    // Ignore storage write errors
  }
}

export function groupWordsIntoClusters(words: LyricWord[]): LyricWord[][] {
  const clusters: LyricWord[][] = [];
  let current: LyricWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    current.push(w);
    if (!w.joinWithNext || i === words.length - 1) {
      clusters.push(current);
      current = [];
    }
  }
  return clusters;
}

/**
 * Isolated ~42fps playback clock for smooth word/syllable karaoke sweeps.
 * Keep this inside leaf lyric components so parent docks and buttons never re-render 42x/sec.
 */
export function useLiveLyricTime(
  audioRef: React.RefObject<HTMLAudioElement | null> | undefined,
  isPlaying: boolean,
  syncMode: LyricRecord['syncMode'] | undefined,
  trackId: string | undefined,
  paused = false
): number {
  const storeTime = usePlaybackTime();
  const [liveTime, setLiveTime] = useState(storeTime);

  useEffect(() => {
    setLiveTime(storeTime);
  }, [storeTime, trackId]);

  useEffect(() => {
    if (paused || !isPlaying || !audioRef?.current || !syncMode || syncMode === 'plain') {
      return;
    }

    // 15ms floor keeps 60Hz locked 1:1 to vsync and 120Hz ProMotion locked 1:2 (zero beat stutter)
    const intervalMs = 15;
    let rafId = 0;
    let lastUpdate = 0;
    let lastAudioTime = -1;

    const syncTick = (now: number) => {
      const el = audioRef.current;
      if (el && now - lastUpdate >= intervalMs) {
        const cur = el.currentTime;
        if (Math.abs(cur - lastAudioTime) > 0.001) {
          lastUpdate = now;
          lastAudioTime = cur;
          setLiveTime(cur);
        }
      }
      rafId = window.requestAnimationFrame(syncTick);
    };

    rafId = window.requestAnimationFrame(syncTick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [paused, isPlaying, audioRef, syncMode, trackId]);

  return !paused && isPlaying && audioRef?.current ? liveTime : storeTime;
}

export interface LineRomanizationMaps {
  hasOtherLanguageLyrics: boolean;
  romanizedWordsMap: Record<string, LyricWord[]>;
  bgRomanizedWordsMap: Record<string, LyricWord[]>;
}

export function buildLineRomanizationMaps(
  structuredLyric: LyricRecord | null
): LineRomanizationMaps {
  const mainMap: Record<string, LyricWord[]> = {};
  const bgMap: Record<string, LyricWord[]> = {};

  if (!structuredLyric || structuredLyric.lines.length === 0) {
    return {
      hasOtherLanguageLyrics: false,
      romanizedWordsMap: mainMap,
      bgRomanizedWordsMap: bgMap,
    };
  }

  const fullText = structuredLyric.lines
    .map((l) => (l.backgroundText ? `${l.text}\n${l.backgroundText}` : l.text))
    .join('\n');
  const isJapanese = hasJapaneseKana(fullText);
  let foundNonLatin = false;

  for (const line of structuredLyric.lines) {
    const romText =
      line.romanized ??
      (hasNonLatinScript(line.text) ? romanizeText(line.text, { isJapanese }) : undefined);
    if (romText) {
      foundNonLatin = true;
      mainMap[line.id] = alignRomanizedWords(
        romText,
        line.words,
        line.startTime >= 0 ? line.startTime : 0,
        line.endTime > line.startTime ? line.endTime : Math.max(0, line.startTime) + 3,
        Boolean(line.isBackgroundOnly)
      );
    }

    if (line.backgroundText) {
      const bgRomText =
        line.backgroundRomanized ??
        (hasNonLatinScript(line.backgroundText)
          ? romanizeText(line.backgroundText, { isJapanese })
          : undefined);
      if (bgRomText) {
        foundNonLatin = true;
        const bgStart =
          line.backgroundStartTime ??
          line.backgroundWords?.[0]?.startTime ??
          (line.startTime >= 0 ? line.startTime : 0);
        const bgEnd =
          line.backgroundEndTime ??
          line.backgroundWords?.[line.backgroundWords.length - 1]?.endTime ??
          bgStart + 2.5;
        bgMap[line.id] = alignRomanizedWords(
          bgRomText,
          line.backgroundWords,
          bgStart,
          bgEnd,
          true
        );
      }
    }
  }

  return {
    hasOtherLanguageLyrics: foundNonLatin,
    romanizedWordsMap: mainMap,
    bgRomanizedWordsMap: bgMap,
  };
}

export interface ActiveLyricState {
  activeLineIndex: number;
  activeLine: LyricLine | null;
  prevLine: LyricLine | null;
  nextLine: LyricLine | null;
  isInterlude: boolean;
  interludeProgress: number;
  lineProgress: number;
  isMainTrackActive: boolean;
  isBgTrackActive: boolean;
}

export function resolveActiveLyricState(
  lyric: LyricRecord | null,
  effectiveTime: number
): ActiveLyricState {
  if (!lyric || lyric.lines.length === 0) {
    return {
      activeLineIndex: -1,
      activeLine: null,
      prevLine: null,
      nextLine: null,
      isInterlude: false,
      interludeProgress: 0,
      lineProgress: 0,
      isMainTrackActive: false,
      isBgTrackActive: false,
    };
  }

  if (lyric.syncMode === 'plain') {
    return {
      activeLineIndex: 0,
      activeLine: lyric.lines[0],
      prevLine: null,
      nextLine: lyric.lines[1] ?? null,
      isInterlude: false,
      interludeProgress: 0,
      lineProgress: 0,
      isMainTrackActive: false,
      isBgTrackActive: false,
    };
  }

  let activeLineIndex = -1;
  for (let i = 0; i < lyric.lines.length; i++) {
    const line = lyric.lines[i];
    if (line.startTime >= 0 && effectiveTime >= line.startTime) {
      activeLineIndex = i;
    }
  }

  let isInterlude = false;
  let interludeProgress = 0;

  if (activeLineIndex === -1) {
    const firstStart = lyric.lines[0].startTime;
    if (firstStart > 1.2 && effectiveTime < firstStart) {
      isInterlude = true;
      interludeProgress = Math.min(1, Math.max(0, effectiveTime / firstStart));
    }
  } else if (activeLineIndex < lyric.lines.length - 1) {
    const cur = lyric.lines[activeLineIndex];
    const next = lyric.lines[activeLineIndex + 1];
    const gap = next.startTime - cur.endTime;
    if (gap >= 2.2 && effectiveTime > cur.endTime + 0.15 && effectiveTime < next.startTime) {
      isInterlude = true;
      interludeProgress = Math.min(1, Math.max(0, (effectiveTime - cur.endTime) / gap));
    }
  }

  const activeLine = activeLineIndex >= 0 ? lyric.lines[activeLineIndex] : null;
  const prevLine = activeLineIndex > 0 ? lyric.lines[activeLineIndex - 1] : null;
  const nextLine =
    activeLineIndex >= 0
      ? lyric.lines[activeLineIndex + 1] ?? null
      : lyric.lines[0] ?? null;

  let lineProgress = 0;
  let isMainTrackActive = false;
  let isBgTrackActive = false;

  if (activeLine) {
    const dur = Math.max(0.25, activeLine.endTime - activeLine.startTime);
    lineProgress = Math.min(1, Math.max(0, (effectiveTime - activeLine.startTime) / dur));

    const mainWords = activeLine.words && activeLine.words.length > 0 ? activeLine.words : null;
    const bgWords =
      activeLine.backgroundWords && activeLine.backgroundWords.length > 0
        ? activeLine.backgroundWords
        : null;

    const mainStart = mainWords ? mainWords[0].startTime : activeLine.startTime;
    const mainEnd = mainWords ? mainWords[mainWords.length - 1].endTime : activeLine.endTime;
    isMainTrackActive =
      effectiveTime >= mainStart - 0.08 && effectiveTime <= Math.max(mainEnd, activeLine.endTime) + 0.25;

    const bgStart = activeLine.backgroundStartTime ?? bgWords?.[0]?.startTime;
    const bgEnd =
      activeLine.backgroundEndTime ?? bgWords?.[bgWords.length - 1]?.endTime ?? activeLine.endTime;
    isBgTrackActive =
      bgStart !== undefined &&
      bgEnd !== undefined &&
      effectiveTime >= bgStart - 0.08 &&
      effectiveTime <= bgEnd + 0.25;
  }

  return {
    activeLineIndex,
    activeLine,
    prevLine,
    nextLine,
    isInterlude,
    interludeProgress,
    lineProgress,
    isMainTrackActive,
    isBgTrackActive,
  };
}

export { getSpicyWordPhysics, LONG_WORD_CHAR_THRESHOLD_SEC };

interface SpicyWordTrackProps {
  keyPrefix: string;
  words: LyricWord[];
  isPrimaryMain: boolean;
  compact?: boolean;
  onWordClick?: (startTime: number) => void;
}

/**
 * Zero-re-render word & character track driven directly via `animateSpicyWordNodes()`
 * inside a single requestAnimationFrame loop (exact Spicy Lyrics architecture).
 */
export const SpicyWordTrack: React.FC<SpicyWordTrackProps> = React.memo(({
  keyPrefix,
  words,
  isPrimaryMain,
  compact = false,
  onWordClick,
}) => {
  const clusters = useMemo(() => groupWordsIntoClusters(words), [words]);
  let globalWordIdx = 0;

  return (
    <span
      className={`inline-flex items-baseline gap-x-[0.28em] ${
        compact ? 'flex-nowrap gap-y-0' : 'flex-wrap gap-y-1'
      }`}
    >
      {clusters.map((cluster, cIdx) => {
        const isSyllableCluster = cluster.length > 1;
        const renderedTokens = cluster.map((word) => {
          const tokenKey = `${keyPrefix}_${globalWordIdx++}`;
          const wordDur = Math.max(0.06, word.endTime - word.startTime);
          const chars = Array.from(word.text);
          const charCount = chars.length;
          const isHeld =
            wordDur >= LONG_WORD_CHAR_THRESHOLD_SEC && charCount >= 2 && charCount <= 28;

          const handleClick = onWordClick
            ? (ev: React.MouseEvent<HTMLSpanElement>) => {
                ev.stopPropagation();
                onWordClick(word.startTime);
              }
            : undefined;

          if (isHeld) {
            return (
              <span
                key={tokenKey}
                data-ev-word="held"
                data-start={word.startTime}
                data-end={word.endTime}
                data-primary={isPrimaryMain ? '1' : '0'}
                onClick={handleClick}
                className={`inline-flex items-baseline whitespace-pre ${
                  onWordClick ? 'cursor-pointer' : ''
                }`}
              >
                {chars.map((ch, charIdx) => (
                  <span
                    key={`${tokenKey}_c${charIdx}`}
                    data-ev-char="1"
                    data-state="upcoming"
                    className="ev-spicy-char ev-spicy-word--held"
                  >
                    {ch}
                  </span>
                ))}
              </span>
            );
          }

          return (
            <span
              key={tokenKey}
              data-ev-word="fast"
              data-start={word.startTime}
              data-end={word.endTime}
              data-primary={isPrimaryMain ? '1' : '0'}
              data-state="upcoming"
              onClick={handleClick}
              className={`ev-spicy-word ev-spicy-word--fast ${
                onWordClick ? 'cursor-pointer' : ''
              }`}
            >
              {word.text}
            </span>
          );
        });

        if (isSyllableCluster) {
          return (
            <span
              key={`${keyPrefix}_cluster_${cIdx}`}
              className="inline-flex items-baseline whitespace-nowrap"
            >
              {renderedTokens}
            </span>
          );
        }
        return renderedTokens[0];
      })}
    </span>
  );
});

interface AnimatedWordTrackProps {
  keyPrefix: string;
  words: LyricWord[];
  effectiveTime: number;
  trackActive: boolean;
  isPrimaryMain: boolean;
  dimClass: string;
  compact?: boolean;
  onWordClick?: (startTime: number) => void;
}

export const AnimatedWordTrack: React.FC<AnimatedWordTrackProps> = ({
  keyPrefix,
  words,
  effectiveTime,
  trackActive,
  isPrimaryMain,
  dimClass,
  compact = false,
  onWordClick,
}) => {
  const clusters = useMemo(() => groupWordsIntoClusters(words), [words]);
  let globalWordIdx = 0;

  return (
    <span
      className={`inline-flex items-baseline gap-x-[0.28em] ${
        compact ? 'flex-nowrap gap-y-0' : 'flex-wrap gap-y-1'
      }`}
    >
      {clusters.map((cluster, cIdx) => {
        const isSyllableCluster = cluster.length > 1;
        const renderedTokens = cluster.map((word) => {
          const tokenKey = `${keyPrefix}_${globalWordIdx++}`;
          const wordDur = Math.max(0.06, word.endTime - word.startTime);
          const physics = getSpicyWordPhysics(wordDur, isPrimaryMain, compact);
          const progress = clamp01((effectiveTime - word.startTime) / wordDur);

          const timeSinceEnd = effectiveTime - word.endTime;
          const isSettling =
            trackActive &&
            physics.isLongHeld &&
            timeSinceEnd >= 0 &&
            timeSinceEnd < physics.settleWindowSec;
          const settleDecay = isSettling
            ? Math.max(0, 1 - easeOutCubic(timeSinceEnd / physics.settleWindowSec))
            : 0;

          const isWordCurrent = trackActive && progress > 0 && progress < 1;
          const isWordCompleted = trackActive && progress >= 1 && !isSettling;

          const handleClick = onWordClick
            ? (ev: React.MouseEvent<HTMLSpanElement>) => {
                ev.stopPropagation();
                onWordClick(word.startTime);
              }
            : undefined;

          if (!trackActive) {
            return (
              <span key={tokenKey} onClick={handleClick} className={dimClass}>
                {word.text}
              </span>
            );
          }

          if (isWordCompleted) {
            return (
              <span
                key={tokenKey}
                onClick={handleClick}
                data-state="done"
                className={`ev-spicy-word ev-spicy-word--fast ${
                  onWordClick ? 'cursor-pointer' : ''
                }`}
              >
                {word.text}
              </span>
            );
          }

          if (!isWordCurrent && !isSettling) {
            return (
              <span
                key={tokenKey}
                onClick={handleClick}
                data-state="upcoming"
                className={`ev-spicy-word ev-spicy-word--fast ${
                  onWordClick ? 'cursor-pointer' : ''
                }`}
              >
                {word.text}
              </span>
            );
          }

          const chars = Array.from(word.text);
          const charCount = chars.length;

          // Fast / rap word: cached static gradient shifted via background-position
          if (!physics.isLongHeld || charCount < 2 || charCount > 28) {
            if (isSettling) {
              return (
                <span
                  key={tokenKey}
                  onClick={handleClick}
                  data-state="lit"
                  className={`ev-spicy-word ev-spicy-word--fast ${
                    onWordClick ? 'cursor-pointer' : ''
                  }`}
                >
                  {word.text}
                </span>
              );
            }

            return (
              <span
                key={tokenKey}
                onClick={handleClick}
                data-state="active"
                className={`ev-spicy-word ev-spicy-word--fast ${
                  onWordClick ? 'cursor-pointer' : ''
                }`}
                style={{ backgroundPosition: `${getSpicyGradientPosPct(progress)}% 0%` }}
              >
                {word.text}
              </span>
            );
          }

          // Long / held word: staggered per-character wave with cached static gradients
          const stagger = physics.waveStagger;
          const windowLen = Math.max(0.24, 1 - stagger);
          const denom = Math.max(1, charCount - 1);

          return (
            <span
              key={tokenKey}
              onClick={handleClick}
              className={`inline-flex items-baseline whitespace-pre ${
                onWordClick ? 'cursor-pointer' : ''
              }`}
            >
              {chars.map((ch, charIdx) => {
                const charStart = (charIdx / denom) * stagger;
                const charP = isSettling
                  ? 1
                  : clamp01((progress - charStart) / windowLen);

                const charEnv = isSettling
                  ? settleDecay * (0.35 + 0.65 * (charIdx / denom)) * 0.6
                  : springEnvelope(charP);

                const charLiftY = -(physics.maxLiftPx * charEnv);
                const charScale = 1 + physics.maxScaleDelta * charEnv;
                const transform =
                  Math.abs(charLiftY) > 0.05 || Math.abs(charScale - 1) > 0.002
                    ? `translate3d(0, ${charLiftY.toFixed(2)}px, 0) scale(${charScale.toFixed(3)})`
                    : undefined;

                if (isSettling || charP >= 1) {
                  return (
                    <span
                      key={`${tokenKey}_c${charIdx}`}
                      data-state="lit"
                      className="ev-spicy-char ev-spicy-word--held"
                      style={transform ? { transform } : undefined}
                    >
                      {ch}
                    </span>
                  );
                }

                if (charP <= 0) {
                  return (
                    <span
                      key={`${tokenKey}_c${charIdx}`}
                      data-state="upcoming"
                      className="ev-spicy-char ev-spicy-word--held"
                      style={transform ? { transform } : undefined}
                    >
                      {ch}
                    </span>
                  );
                }

                return (
                  <span
                    key={`${tokenKey}_c${charIdx}`}
                    data-state="active"
                    className="ev-spicy-char ev-spicy-word--held"
                    style={{
                      backgroundPosition: `${getSpicyGradientPosPct(charP)}% 0%`,
                      ...(transform ? { transform } : {}),
                    }}
                  >
                    {ch}
                  </span>
                );
              })}
            </span>
          );
        });

        if (isSyllableCluster) {
          return (
            <span
              key={`${keyPrefix}_cluster_${cIdx}`}
              className="inline-flex items-baseline whitespace-nowrap"
            >
              {renderedTokens}
            </span>
          );
        }
        return renderedTokens[0];
      })}
    </span>
  );
};
