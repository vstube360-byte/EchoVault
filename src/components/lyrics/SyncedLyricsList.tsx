import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LyricLine, LyricRecord, LyricWord } from '../../types/music';
import { getPlaybackTimeSnapshot, subscribePlaybackTime } from '../../utils/backgroundStore';
import { getYouTubeTimeSnapshot, isYouTubePlaybackActive } from '../../utils/youtubePlayer';
import {
  bindRenderedLinesToLyricsObject,
  ClearLyricsContentArrays,
  createLyricsStore,
  LyricsStore,
  SpicyTrackLineMeta,
} from '../../utils/lyrics/spicy/lyrics';
import { Lyrics } from '../../utils/lyrics/spicy/Animator/Main';
import {
  clearSpicyAnimatorCaches,
  createLyricsAnimatorState,
  LyricsAnimatorState,
  setBlurringLastLine,
} from '../../utils/lyrics/spicy/Animator/Lyrics/LyricsAnimator';
import { IsLetterCapable } from '../../utils/lyrics/spicy/Animator/Shared';
import { Spring } from '../../utils/lyrics/spicy/Spring';
import { DEFAULT_LYRIC_LEAD_SEC, groupWordsIntoClusters } from './lyricsMenuUtils';

const CJK_RE = /[\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF]/;
const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface SyncedLyricsListProps {
  trackId: string;
  lyric: LyricRecord;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  showRomanization: boolean;
  romanizedWordsMap: Record<string, LyricWord[]>;
  bgRomanizedWordsMap: Record<string, LyricWord[]>;
  onSeek: (time: number) => void;
  compact: boolean;
  cinemaMode: boolean;
  fullscreenMode: boolean;
  textPrimary: string;
  textMuted: string;
}

type RenderEntry =
  | {
      kind: 'dot';
      id: string;
      startTimeMs: number;
      endTimeMs: number;
    }
  | {
      kind: 'line';
      id: string;
      line: LyricLine;
      startTimeMs: number;
      endTimeMs: number;
      oppositeAligned: boolean;
      showSpeakerLabel: boolean;
    };

function isOppositeSpeaker(speaker: string | undefined, primarySpeaker: string | null): boolean {
  if (!speaker) return false;
  const s = speaker.trim().toLowerCase();
  if (/^(v2|b|2|right|female|alt)$/.test(s)) return true;
  if (primarySpeaker && s !== primarySpeaker) return true;
  return false;
}

function buildRenderEntries(lines: LyricLine[], isPlain: boolean): RenderEntry[] {
  if (lines.length === 0) return [];
  if (isPlain) {
    return lines.map((line) => ({
      kind: 'line' as const,
      id: line.id,
      line,
      startTimeMs: -1,
      endTimeMs: -1,
      oppositeAligned: false,
      showSpeakerLabel: false,
    }));
  }

  // Detect primary speaker so secondary speakers naturally align on the right (Spicy duet style)
  let primarySpeaker: string | null = null;
  const distinctSpeakers = new Set<string>();
  for (const line of lines) {
    if (line.speaker?.trim()) {
      const normalized = line.speaker.trim().toLowerCase();
      if (!primarySpeaker) primarySpeaker = normalized;
      distinctSpeakers.add(normalized);
    }
  }
  const hasMultipleSpeakers = distinctSpeakers.size > 1;

  const entries: RenderEntry[] = [];
  let maxEndMs = 0;

  // Intro musical interlude dots
  const firstLine = lines[0];
  if (firstLine && firstLine.startTime > 1.2) {
    entries.push({
      kind: 'dot',
      id: `sl_dot_intro`,
      startTimeMs: 0,
      endTimeMs: firstLine.startTime * 1000,
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mainWords = line.words && line.words.length > 0 ? line.words : null;
    const bgWords =
      line.backgroundWords && line.backgroundWords.length > 0 ? line.backgroundWords : null;
    const mainEnd = mainWords ? mainWords[mainWords.length - 1].endTime : line.endTime;
    const bgEnd =
      line.backgroundEndTime ?? (bgWords ? bgWords[bgWords.length - 1].endTime : line.endTime);
    const effectiveEnd = Math.max(line.endTime, mainEnd, bgEnd, line.startTime + 0.3);

    const startTimeMs = Math.max(0, line.startTime * 1000);
    const endTimeMs = Math.max(startTimeMs + 250, effectiveEnd * 1000);
    if (endTimeMs > maxEndMs) maxEndMs = endTimeMs;

    const oppositeAligned = hasMultipleSpeakers && isOppositeSpeaker(line.speaker, primarySpeaker);
    entries.push({
      kind: 'line',
      id: line.id,
      line,
      startTimeMs,
      endTimeMs,
      oppositeAligned,
      showSpeakerLabel: hasMultipleSpeakers && Boolean(line.speaker),
    });

    // Mid-song musical interlude dots (gap >= 2.2s)
    if (i < lines.length - 1) {
      const nextStartMs = lines[i + 1].startTime * 1000;
      const gapMs = nextStartMs - maxEndMs;
      if (gapMs >= 2200) {
        entries.push({
          kind: 'dot',
          id: `sl_dot_after_${line.id}`,
          startTimeMs: maxEndMs,
          endTimeMs: nextStartMs,
        });
      }
    }
  }

  return entries;
}

interface SpicyWordRowProps {
  keyPrefix: string;
  words: LyricWord[];
  isBg?: boolean;
  onSeekWord: (startTimeSec: number) => void;
}

const SpicyWordRow: React.FC<SpicyWordRowProps> = React.memo(({
  keyPrefix,
  words,
  isBg = false,
  onSeekWord,
}) => {
  const clusters = useMemo(() => groupWordsIntoClusters(words), [words]);
  let globalIdx = 0;

  return (
    <>
      {clusters.map((cluster, cIdx) => {
        const isLastCluster = cIdx === clusters.length - 1;
        const clusterText = cluster.map((w) => w.text).join('');
        const clusterStartMs = cluster[0].startTime * 1000;
        const clusterEndMs = cluster[cluster.length - 1].endTime * 1000;
        const clusterDurationMs = Math.max(0, clusterEndMs - clusterStartMs);
        const totalChars = Array.from(clusterText).length;
        const hasCjk = CJK_RE.test(clusterText);
        // Only lock short non-CJK syllable clusters together so long CJK/Korean lines wrap naturally
        const keepTogether = cluster.length > 1 && !hasCjk && totalChars <= 16;
        const useFlameGroup =
          !isBg &&
          !hasCjk &&
          IsLetterCapable(totalChars, clusterDurationMs, isBg) &&
          cluster.every((w) => Array.from(w.text).length > 0);
        const flameGroupId = useFlameGroup && cluster.length > 1 ? `${keyPrefix}_fg_${cIdx}` : undefined;

        const rendered = cluster.map((word, wInClusterIdx) => {
          const wKey = `${keyPrefix}_${globalIdx++}`;
          const startMs = word.startTime * 1000;
          const endMs = Math.max(startMs + 40, word.endTime * 1000);
          const chars = Array.from(word.text);
          const shouldSplit =
            useFlameGroup || (!isBg && !hasCjk && IsLetterCapable(chars.length, endMs - startMs, isBg));
          const isLastInCluster = wInClusterIdx === cluster.length - 1;
          const needsGap = !isLastCluster && isLastInCluster && !keepTogether;

          const handleClick = (ev: React.MouseEvent<HTMLSpanElement>) => {
            ev.stopPropagation();
            onSeekWord(word.startTime);
          };

          if (shouldSplit) {
            return (
              <span
                key={wKey}
                data-sl-word="group"
                data-start-ms={startMs}
                data-end-ms={endMs}
                data-bg={isBg ? '1' : '0'}
                data-word-letters={totalChars}
                {...(flameGroupId ? { 'data-flame-group': flameGroupId } : {})}
                onClick={handleClick}
                className={`sl-letterGroup ${needsGap ? 'sl-token-gap' : ''}`}
              >
                {chars.map((ch, charIdx) => (
                  <span
                    key={`${wKey}_c${charIdx}`}
                    data-sl-letter="1"
                    className="sl-letter"
                  >
                    {ch}
                  </span>
                ))}
              </span>
            );
          }

          return (
            <span
              key={wKey}
              data-sl-word="word"
              data-start-ms={startMs}
              data-end-ms={endMs}
              data-bg={isBg ? '1' : '0'}
              data-word-letters={chars.length}
              onClick={handleClick}
              className={`sl-word ${isBg ? 'sl-bg-word' : ''} ${needsGap ? 'sl-token-gap' : ''}`}
            >
              {word.text}
            </span>
          );
        });

        if (keepTogether) {
          return (
            <span
              key={`${keyPrefix}_cl_${cIdx}`}
              className={`sl-word-cluster ${!isLastCluster ? 'sl-token-gap' : ''}`}
            >
              {rendered}
            </span>
          );
        }

        return (
          <React.Fragment key={`${keyPrefix}_cl_${cIdx}`}>
            {rendered}
          </React.Fragment>
        );
      })}
    </>
  );
});

interface SpicyRomWordRowProps {
  keyPrefix: string;
  words: LyricWord[];
  role: 'main' | 'bg';
  onSeekWord: (startTimeSec: number) => void;
}

const SpicyRomWordRow: React.FC<SpicyRomWordRowProps> = React.memo(({
  keyPrefix,
  words,
  role,
  onSeekWord,
}) => {
  const clusters = useMemo(() => groupWordsIntoClusters(words), [words]);
  let globalIdx = 0;

  return (
    <>
      {clusters.map((cluster, cIdx) => {
        const isLastCluster = cIdx === clusters.length - 1;
        const clusterText = cluster.map((w) => w.text).join('');
        const totalChars = Array.from(clusterText).length;
        const keepTogether = cluster.length > 1 && totalChars <= 18;

        const rendered = cluster.map((word, wInClusterIdx) => {
          const wKey = `${keyPrefix}_r_${globalIdx++}`;
          const startMs = word.startTime * 1000;
          const endMs = Math.max(startMs + 40, word.endTime * 1000);
          const isLastInCluster = wInClusterIdx === cluster.length - 1;
          const needsGap = !isLastCluster && isLastInCluster && !keepTogether;

          return (
            <span
              key={wKey}
              data-sl-rom-word={role}
              data-start-ms={startMs}
              data-end-ms={endMs}
              data-bg={role === 'bg' ? '1' : '0'}
              data-word-letters={Array.from(word.text).length}
              onClick={(ev) => {
                ev.stopPropagation();
                onSeekWord(word.startTime);
              }}
              className={`sl-rom-word ${role === 'bg' ? 'sl-rom-word--bg' : ''} ${
                needsGap ? 'sl-token-gap' : ''
              }`}
            >
              {word.text}
            </span>
          );
        });

        if (keepTogether) {
          return (
            <span
              key={`${keyPrefix}_rcl_${cIdx}`}
              className={`sl-word-cluster ${!isLastCluster ? 'sl-token-gap' : ''}`}
            >
              {rendered}
            </span>
          );
        }

        return (
          <React.Fragment key={`${keyPrefix}_rcl_${cIdx}`}>
            {rendered}
          </React.Fragment>
        );
      })}
    </>
  );
});

/**
 * Authentic Spikerko/spicy-lyrics Bloom Renderer integrated into EchoVault.
 *
 * Driven directly by:
 * - `bindRenderedLinesToLyricsObject` (lyrics.ts)
 * - `Lyrics.TimeSetter` (Animator/Lyrics/LyricsSetter.ts)
 * - `Lyrics.Animate` (Animator/Lyrics/LyricsAnimator.ts)
 *
 * Zero React re-renders during playback: all gradients, lift springs, letter-flame
 * horizontal waves, interlude breathing dots, and distance blurs update smoothly in
 * a single batched requestAnimationFrame loop.
 */
export const SyncedLyricsList: React.FC<SyncedLyricsListProps> = React.memo(({
  trackId,
  lyric,
  audioRef,
  isPlaying,
  showRomanization,
  romanizedWordsMap,
  bgRomanizedWordsMap,
  onSeek,
  compact,
  cinemaMode,
  fullscreenMode,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const entryRefs = useRef<Array<HTMLElement | null>>([]);
  const userScrollingUntilRef = useRef<number>(0);
  const activeManualScrollUntilRef = useRef<number>(0);
  const programmaticScrollUntilRef = useRef<number>(0);
  const isUserReadingRef = useRef<boolean>(false);
  const manualScrollTimerRef = useRef<number | null>(null);
  const scrollAnimRafRef = useRef<number | null>(null);
  const scrollSpringRef = useRef<Spring>(new Spring(0, 1.85, 0.94));
  const lastSpringPerfRef = useRef<number>(0);
  const lastScrollPosRef = useRef<number>(0);
  const mediaClockRef = useRef<{ mediaTime: number; perfNow: number }>({
    mediaTime: 0,
    perfNow: 0,
  });
  const lyricsStoreRef = useRef<LyricsStore | null>(null);
  if (!lyricsStoreRef.current) lyricsStoreRef.current = createLyricsStore();
  const animatorStateRef = useRef<LyricsAnimatorState | null>(null);
  if (!animatorStateRef.current) animatorStateRef.current = createLyricsAnimatorState();
  const lastFocusedEntryRef = useRef<number>(-1);
  const [hasFocusLine, setHasFocusLine] = useState(false);
  const [isUserReading, setIsUserReading] = useState(false);

  const isPlain = lyric.syncMode === 'plain';
  const isWordMode = lyric.syncMode === 'word';

  const entries = useMemo(() => buildRenderEntries(lyric.lines, isPlain), [lyric.lines, isPlain]);

  const lineMetaList = useMemo<SpicyTrackLineMeta[]>(
    () =>
      entries.map((entry, idx) =>
        entry.kind === 'dot'
          ? {
              index: idx,
              startTimeMs: entry.startTimeMs,
              endTimeMs: entry.endTimeMs,
              isDotLine: true,
            }
          : {
              index: idx,
              startTimeMs: entry.startTimeMs,
              endTimeMs: entry.endTimeMs,
              isBackgroundOnly: Boolean(entry.line.isBackgroundOnly),
              oppositeAligned: entry.oppositeAligned,
            }
      ),
    [entries]
  );

  const getEffectiveTimeMs = useCallback(
    (baseTimeSec: number) => (baseTimeSec + DEFAULT_LYRIC_LEAD_SEC - lyric.offsetMs / 1000) * 1000,
    [lyric.offsetMs]
  );

  const cancelSmoothScroll = useCallback(() => {
    if (scrollAnimRafRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = null;
    }
  }, []);

  const writeProgrammaticScroll = useCallback((container: HTMLDivElement, top: number) => {
    programmaticScrollUntilRef.current = performance.now() + 90;
    container.scrollTop = top;
  }, []);

  const animateScrollToTarget = useCallback(
    (targetTop: number) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const spring = scrollSpringRef.current;
      if (scrollAnimRafRef.current === null) {
        spring.SetGoal(container.scrollTop, true);
        lastScrollPosRef.current = container.scrollTop;
        lastSpringPerfRef.current = performance.now();
      }
      spring.SetGoal(targetTop);

      if (prefersReducedMotion()) {
        spring.SetGoal(targetTop, true);
        writeProgrammaticScroll(container, targetTop);
        return;
      }

      if (scrollAnimRafRef.current !== null) return;

      const step = (now: number) => {
        if (Date.now() < userScrollingUntilRef.current) {
          scrollAnimRafRef.current = null;
          return;
        }
        const rawDt = (now - lastSpringPerfRef.current) / 1000;
        lastSpringPerfRef.current = now;
        const dt = Math.min(0.05, Math.max(0.001, rawDt));

        const nextPos = spring.Step(dt);
        if (Math.abs(nextPos - lastScrollPosRef.current) >= 0.5) {
          lastScrollPosRef.current = nextPos;
          writeProgrammaticScroll(container, nextPos);
        }

        if (spring.CanSleep()) {
          const finalGoal = spring.GetGoal();
          writeProgrammaticScroll(container, finalGoal);
          lastScrollPosRef.current = finalGoal;
          scrollAnimRafRef.current = null;
          return;
        }
        scrollAnimRafRef.current = window.requestAnimationFrame(step);
      };

      scrollAnimRafRef.current = window.requestAnimationFrame(step);
    },
    [writeProgrammaticScroll]
  );

  const scrollEntryToFocus = useCallback(
    (entryIdx: number, immediate = false) => {
      if (entryIdx < 0) return;
      if (!immediate && Date.now() < userScrollingUntilRef.current) return;
      const container = scrollContainerRef.current;
      const targetEl = entryRefs.current[entryIdx];
      if (!container || !targetEl || container.clientHeight === 0) return;

      let offsetTop = 0;
      let node: HTMLElement | null = targetEl;
      while (node && node !== container) {
        offsetTop += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      const targetCenter = offsetTop + targetEl.offsetHeight / 2;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const focalRatio = fullscreenMode ? 0.41 : 0.37;
      const targetScrollTop = Math.max(
        0,
        Math.min(maxScroll, targetCenter - container.clientHeight * focalRatio)
      );

      if (immediate) {
        cancelSmoothScroll();
        scrollSpringRef.current.SetGoal(targetScrollTop, true);
        lastScrollPosRef.current = targetScrollTop;
        writeProgrammaticScroll(container, targetScrollTop);
      } else {
        animateScrollToTarget(targetScrollTop);
      }
    },
    [animateScrollToTarget, cancelSmoothScroll, fullscreenMode, writeProgrammaticScroll]
  );

  const setReadingMode = useCallback((reading: boolean) => {
    if (isUserReadingRef.current === reading) return;
    isUserReadingRef.current = reading;
    scrollContainerRef.current?.classList.toggle('sl-lyrics-content--reading', reading);
    setIsUserReading(reading);
  }, []);

  // Bind rendered DOM elements into this instance's isolated Spicy Lyrics store
  useEffect(() => {
    const store = lyricsStoreRef.current!;
    const animState = animatorStateRef.current!;
    entryRefs.current.length = entries.length;
    clearSpicyAnimatorCaches(animState);
    bindRenderedLinesToLyricsObject(lyric, lineMetaList, entryRefs.current, store);
    setBlurringLastLine(null, animState);

    const baseTime = isYouTubePlaybackActive()
      ? getYouTubeTimeSnapshot()
      : audioRef?.current
        ? audioRef.current.currentTime
        : getPlaybackTimeSnapshot();
    const posMs = getEffectiveTimeMs(baseTime);
    Lyrics.TimeSetter(posMs, store);
    const focusIdx = Lyrics.Animate(posMs, store, animState);
    lastFocusedEntryRef.current = focusIdx;
    setHasFocusLine(focusIdx >= 0);

    if (!isPlain && focusIdx >= 0 && Date.now() >= userScrollingUntilRef.current) {
      requestAnimationFrame(() => scrollEntryToFocus(focusIdx, true));
    }

    return () => {
      ClearLyricsContentArrays(store);
      clearSpicyAnimatorCaches(animState);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, lyric, lineMetaList, showRomanization]);

  // Reset scroll state cleanly on track switch
  useEffect(() => {
    cancelSmoothScroll();
    lastFocusedEntryRef.current = -1;
    setHasFocusLine(false);
    userScrollingUntilRef.current = 0;
    activeManualScrollUntilRef.current = 0;
    scrollSpringRef.current.SetGoal(0, true);
    lastScrollPosRef.current = 0;
    mediaClockRef.current = { mediaTime: 0, perfNow: performance.now() };
    setReadingMode(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
    if (scrollContainerRef.current) {
      writeProgrammaticScroll(scrollContainerRef.current, 0);
    }
  }, [trackId, cancelSmoothScroll, setReadingMode, writeProgrammaticScroll]);

  // Sync imperatively on store time updates (seeking while paused, initial load, offset change) — ZERO React re-renders
  useEffect(() => {
    if (isPlain) return;
    const store = lyricsStoreRef.current!;
    const animState = animatorStateRef.current!;
    const syncOnce = () => {
      if (performance.now() < activeManualScrollUntilRef.current) return;
      const baseTime = isYouTubePlaybackActive()
        ? getYouTubeTimeSnapshot()
        : audioRef?.current
          ? audioRef.current.currentTime
          : getPlaybackTimeSnapshot();
      mediaClockRef.current = { mediaTime: baseTime, perfNow: performance.now() };
      const posMs = getEffectiveTimeMs(baseTime);
      Lyrics.TimeSetter(posMs, store);
      const focusIdx = Lyrics.Animate(posMs, store, animState);
      if (focusIdx >= 0 && focusIdx !== lastFocusedEntryRef.current) {
        const hadFocus = lastFocusedEntryRef.current >= 0;
        lastFocusedEntryRef.current = focusIdx;
        if (!hadFocus) setHasFocusLine(true);
        scrollEntryToFocus(focusIdx);
      }
    };
    syncOnce();
    return subscribePlaybackTime(syncOnce);
  }, [isPlaying, isPlain, audioRef, getEffectiveTimeMs, scrollEntryToFocus]);

  // Primary 60/120fps Spicy Lyrics rAF animation loop with smooth media-clock interpolation
  useEffect(() => {
    if (!isPlaying || isPlain) return;
    if (!isYouTubePlaybackActive() && !audioRef?.current) return;
    const store = lyricsStoreRef.current!;
    const animState = animatorStateRef.current!;

    const readInitial = () =>
      isYouTubePlaybackActive()
        ? getYouTubeTimeSnapshot()
        : audioRef?.current
          ? audioRef.current.currentTime
          : getPlaybackTimeSnapshot();
    mediaClockRef.current = {
      mediaTime: readInitial(),
      perfNow: performance.now(),
    };

    let rafId = 0;
    const tick = (now: number) => {
      const ytActive = isYouTubePlaybackActive();
      const el = audioRef?.current;
      if ((ytActive || el) && now >= activeManualScrollUntilRef.current) {
        const rawTime = ytActive ? getYouTubeTimeSnapshot() : el!.currentTime;
        const clock = mediaClockRef.current;
        let smoothTime = rawTime;
        if (Math.abs(rawTime - clock.mediaTime) > 0.0005) {
          clock.mediaTime = rawTime;
          clock.perfNow = now;
        } else if (!ytActive && el && !el.paused && !el.ended) {
          // Interpolate between coarse browser audio.currentTime ticks (up to 75ms)
          const extraSec = Math.min(0.075, Math.max(0, (now - clock.perfNow) / 1000)) * (el.playbackRate || 1);
          smoothTime = rawTime + extraSec;
        }

        const posMs = getEffectiveTimeMs(smoothTime);
        Lyrics.TimeSetter(posMs, store);
        const focusIdx = Lyrics.Animate(posMs, store, animState);
        if (focusIdx >= 0 && focusIdx !== lastFocusedEntryRef.current) {
          const hadFocus = lastFocusedEntryRef.current >= 0;
          lastFocusedEntryRef.current = focusIdx;
          if (!hadFocus) setHasFocusLine(true);
          scrollEntryToFocus(focusIdx);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, isPlain, audioRef, getEffectiveTimeMs, scrollEntryToFocus]);

  useEffect(() => {
    return () => {
      cancelSmoothScroll();
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
      }
    };
  }, [cancelSmoothScroll]);

  const seekWordTo = useCallback(
    (startTimeSec: number) => {
      userScrollingUntilRef.current = 0;
      activeManualScrollUntilRef.current = 0;
      setReadingMode(false);
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
        manualScrollTimerRef.current = null;
      }
      onSeek(Math.max(0, startTimeSec + lyric.offsetMs / 1000));
    },
    [onSeek, lyric.offsetMs, setReadingMode]
  );

  const handleManualScrollIntent = useCallback(() => {
    cancelSmoothScroll();
    activeManualScrollUntilRef.current = performance.now() + 140;
    userScrollingUntilRef.current = Date.now() + 4500;
    setReadingMode(true);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      if (Date.now() >= userScrollingUntilRef.current - 50) {
        setReadingMode(false);
      }
      manualScrollTimerRef.current = null;
    }, 4550);
  }, [cancelSmoothScroll, setReadingMode]);

  const handleNativeScroll = useCallback(() => {
    if (performance.now() < programmaticScrollUntilRef.current) return;
    handleManualScrollIntent();
  }, [handleManualScrollIntent]);

  const snapBackToActiveLine = useCallback(() => {
    userScrollingUntilRef.current = 0;
    activeManualScrollUntilRef.current = 0;
    setReadingMode(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
    if (lastFocusedEntryRef.current >= 0) {
      scrollEntryToFocus(lastFocusedEntryRef.current);
    }
  }, [scrollEntryToFocus, setReadingMode]);

  const mainTextSizeClass = (isBgOnly: boolean) =>
    isBgOnly
      ? fullscreenMode
        ? 'text-[22px] sm:text-[28px] lg:text-[34px]'
        : compact
          ? 'text-[15px] sm:text-[17px]'
          : 'text-[19px] md:text-[24px]'
      : fullscreenMode
        ? 'text-[31px] sm:text-[42px] lg:text-[52px]'
        : compact
          ? 'text-[21px] sm:text-[24px]'
          : 'text-[27px] md:text-[35px]';

  const bgTextSizeClass = fullscreenMode
    ? 'text-[19px] sm:text-[24px] lg:text-[28px]'
    : compact
      ? 'text-[13.5px] sm:text-[15px]'
      : 'text-[17px] md:text-[21px]';

  const romTextSizeClass = fullscreenMode
    ? 'text-[14.5px] sm:text-[17px] lg:text-[19px]'
    : compact
      ? 'text-[12px] sm:text-[13px]'
      : 'text-[13.5px] md:text-[16px]';

  const bgRomTextSizeClass = fullscreenMode
    ? 'text-[13px] sm:text-[14.5px] lg:text-[16px]'
    : compact
      ? 'text-[11px] sm:text-[12px]'
      : 'text-[12px] md:text-[14px]';

  return (
    <div
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${
        compact ? 'mt-0' : 'mt-1'
      }`}
    >
      {isUserReading && hasFocusLine && !isPlain && (
        <button
          type="button"
          onClick={snapBackToActiveLine}
          className={`absolute z-20 flex cursor-pointer items-center gap-1.5 rounded-full border font-semibold shadow-lg transition-transform hover:scale-105 ${
            cinemaMode || fullscreenMode
              ? 'border-white/20 bg-black/60 text-white'
              : 'border-ev-border bg-ev-elevated/90 text-ev-text'
          } ${
            compact
              ? 'right-2 top-2 min-h-[28px] px-2.5 py-0.5 text-[10.5px]'
              : 'right-3 top-3 min-h-[34px] px-3.5 py-1 text-[11px]'
          }`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-ev-accent" />
          Sync
        </button>
      )}

      <div
        ref={scrollContainerRef}
        onScroll={handleNativeScroll}
        onWheel={handleManualScrollIntent}
        onTouchStart={handleManualScrollIntent}
        onTouchMove={handleManualScrollIntent}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button,[role="button"]')) return;
          handleManualScrollIntent();
        }}
        className={`ev-scroll sl-lyrics-content min-h-0 flex-1 overflow-y-auto overflow-x-hidden touch-pan-y ${
          isPlain ? 'sl-lyrics-content--static' : ''
        } ${
          fullscreenMode
            ? 'px-3 sm:px-6'
            : compact
              ? 'px-2'
              : 'px-2 sm:px-4'
        }`}
      >
        <div
          className={`flex flex-col ${
            fullscreenMode
              ? 'gap-y-6 pb-[34vh] pt-[24vh] sm:gap-y-7'
              : compact
                ? 'gap-y-4 py-12'
                : 'gap-y-5 pb-[28vh] pt-[18vh]'
          }`}
        >
          {entries.map((entry, idx) => {
            if (entry.kind === 'dot') {
              return (
                <div
                  key={entry.id}
                  ref={(el) => {
                    entryRefs.current[idx] = el;
                  }}
                  aria-label="Instrumental interlude"
                  className="sl-line sl-dot-line NotSung"
                >
                  <div className="sl-dotGroup">
                    {[0, 1, 2].map((d) => (
                      <span
                        key={d}
                        data-sl-dot="1"
                        className={`sl-dot ${fullscreenMode ? 'sl-dot--fullscreen' : ''}`}
                      />
                    ))}
                  </div>
                </div>
              );
            }

            const { line, oppositeAligned, showSpeakerLabel } = entry;
            const mainWords = line.words && line.words.length > 0 ? line.words : null;
            const bgWords =
              line.backgroundWords && line.backgroundWords.length > 0
                ? line.backgroundWords
                : null;
            const romWords = romanizedWordsMap[line.id];
            const bgRomWords = bgRomanizedWordsMap[line.id];
            const isSeekable = !isPlain && line.startTime >= 0;

            return (
              <div
                key={entry.id}
                ref={(el) => {
                  entryRefs.current[idx] = el;
                }}
                role={isSeekable ? 'button' : undefined}
                tabIndex={isSeekable ? 0 : undefined}
                onClick={() => {
                  if (isSeekable) seekWordTo(line.startTime);
                }}
                onKeyDown={(e) => {
                  if (isSeekable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    seekWordTo(line.startTime);
                  }
                }}
                className={`sl-line NotSung ${
                  line.isBackgroundOnly ? 'sl-bg-line' : ''
                } ${oppositeAligned ? 'sl-opposite-aligned' : ''} ${
                  isSeekable ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                {showSpeakerLabel && line.speaker && (
                  <span className="sl-speaker-tag">{line.speaker}</span>
                )}

                <div className={`sl-line-row ${mainTextSizeClass(Boolean(line.isBackgroundOnly))}`}>
                  {isWordMode && mainWords ? (
                    <SpicyWordRow
                      keyPrefix={`${line.id}_m`}
                      words={mainWords}
                      isBg={Boolean(line.isBackgroundOnly)}
                      onSeekWord={seekWordTo}
                    />
                  ) : (
                    <span className="sl-line-text">{line.text}</span>
                  )}
                </div>

                {showRomanization && romWords && romWords.length > 0 && (
                  <div
                    data-sl-rom-row="main"
                    className={`sl-romanized-row ${isWordMode ? 'sl-romanized-row--words' : ''} ${romTextSizeClass}`}
                  >
                    {isWordMode ? (
                      <SpicyRomWordRow
                        keyPrefix={`${line.id}_m`}
                        words={romWords}
                        role="main"
                        onSeekWord={seekWordTo}
                      />
                    ) : (
                      <span className="sl-rom-sweep-text">
                        {line.romanized ||
                          romWords
                            .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                            .join('')
                            .trim()}
                      </span>
                    )}
                  </div>
                )}

                {(bgWords || line.backgroundText) && (
                  <div className={`sl-bg-row ${bgTextSizeClass}`}>
                    {isWordMode && bgWords ? (
                      <SpicyWordRow
                        keyPrefix={`${line.id}_bg`}
                        words={bgWords}
                        isBg
                        onSeekWord={seekWordTo}
                      />
                    ) : (
                      <span className="sl-line-text">{line.backgroundText}</span>
                    )}
                  </div>
                )}

                {showRomanization && bgRomWords && bgRomWords.length > 0 && (
                  <div
                    data-sl-rom-row="bg"
                    className={`sl-romanized-row sl-romanized-row--bg ${isWordMode ? 'sl-romanized-row--words' : ''} ${bgRomTextSizeClass}`}
                  >
                    {isWordMode ? (
                      <SpicyRomWordRow
                        keyPrefix={`${line.id}_bg`}
                        words={bgRomWords}
                        role="bg"
                        onSeekWord={seekWordTo}
                      />
                    ) : (
                      <span className="sl-rom-sweep-text">
                        {line.backgroundRomanized ||
                          bgRomWords
                            .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                            .join('')
                            .trim()}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});
