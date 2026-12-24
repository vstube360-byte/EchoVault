import React, { useEffect, useMemo, useState } from 'react';
import { LyricLine, LyricRecord, LyricWord } from '../types/music';
import { usePlaybackTime } from '../utils/backgroundStore';
import {
  alignRomanizedWords,
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from '../utils/romanize';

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
  trackId: string | undefined
): number {
  const storeTime = usePlaybackTime();
  const [liveTime, setLiveTime] = useState(storeTime);

  useEffect(() => {
    setLiveTime(storeTime);
  }, [storeTime, trackId]);

  useEffect(() => {
    if (!isPlaying || !audioRef?.current || !syncMode || syncMode === 'plain') {
      return;
    }

    const intervalMs = 24;
    let rafId = 0;
    let lastUpdate = 0;

    const syncTick = (now: number) => {
      const el = audioRef.current;
      if (el && now - lastUpdate >= intervalMs) {
        lastUpdate = now;
        setLiveTime(el.currentTime);
      }
      rafId = window.requestAnimationFrame(syncTick);
    };

    rafId = window.requestAnimationFrame(syncTick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, audioRef, syncMode, trackId]);

  return isPlaying && audioRef?.current ? liveTime : storeTime;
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
        compact ? 'flex-nowrap gap-y-0' : 'flex-wrap gap-y-0.5'
      }`}
    >
      {clusters.map((cluster, cIdx) => {
        const isSyllableCluster = cluster.length > 1;
        const renderedTokens = cluster.map((word) => {
          const tokenKey = `${keyPrefix}_${globalWordIdx++}`;
          const wordDur = Math.max(0.06, word.endTime - word.startTime);
          const progress =
            effectiveTime <= word.startTime
              ? 0
              : effectiveTime >= word.endTime
                ? 1
                : (effectiveTime - word.startTime) / wordDur;

          const isWordCurrent = trackActive && progress > 0 && progress < 1;
          const isWordBefore = trackActive && progress >= 1;

          if (!trackActive) {
            return (
              <span
                key={tokenKey}
                onClick={
                  onWordClick
                    ? (ev) => {
                        ev.stopPropagation();
                        onWordClick(word.startTime);
                      }
                    : undefined
                }
                className={`${dimClass} transition-opacity duration-200`}
              >
                {word.text}
              </span>
            );
          }

          const pct = Math.round(progress * 100);
          // Active word -> BRIGHT spotlight; words before & upcoming -> DIM
          const sweepBg = isWordBefore
            ? 'linear-gradient(90deg, var(--ev-word-past) 0%, var(--ev-word-past) 100%)'
            : isWordCurrent
              ? `linear-gradient(90deg, var(--ev-word-lit) 0%, var(--ev-word-lit) ${Math.min(
                  100,
                  Math.max(24, pct + 18)
                )}%, var(--ev-word-dim) ${Math.min(
                  100,
                  pct + 40
                )}%, var(--ev-word-dim) 100%)`
              : 'linear-gradient(90deg, var(--ev-word-dim) 0%, var(--ev-word-dim) 100%)';

          const glowFilter = isWordCurrent
            ? isPrimaryMain
              ? compact
                ? 'drop-shadow(0 0 8px var(--ev-word-glow))'
                : 'drop-shadow(0 0 13px var(--ev-word-glow))'
              : 'drop-shadow(0 0 7px var(--ev-word-glow))'
            : 'none';

          const liftTransform = isWordCurrent
            ? isPrimaryMain
              ? compact
                ? 'translate3d(0, -1.5px, 0) scale(1.04)'
                : 'translate3d(0, -2.5px, 0) scale(1.05)'
              : compact
                ? 'translate3d(0, -1px, 0) scale(1.02)'
                : 'translate3d(0, -1.5px, 0) scale(1.03)'
            : 'translate3d(0, 0px, 0) scale(1)';

          return (
            <span
              key={tokenKey}
              onClick={
                onWordClick
                  ? (ev) => {
                      ev.stopPropagation();
                      onWordClick(word.startTime);
                    }
                  : undefined
              }
              className={`ev-word-fill inline-block ${onWordClick ? 'cursor-pointer' : ''}`}
              style={{
                backgroundImage: sweepBg,
                filter: glowFilter,
                transform: liftTransform,
              }}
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
};
