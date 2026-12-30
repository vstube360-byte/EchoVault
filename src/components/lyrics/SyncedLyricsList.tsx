import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LyricLine, LyricRecord, LyricWord } from '../../types/music';
import { usePlaybackTime } from '../../utils/backgroundStore';
import {
  bindRenderedLinesToLyricsObject,
  ClearLyricsContentArrays,
  SpicyTrackLineMeta,
} from '../../utils/lyrics/spicy/lyrics';
import { Lyrics } from '../../utils/lyrics/spicy/Animator/Main';
import {
  clearSpicyAnimatorCaches,
  setBlurringLastLine,
} from '../../utils/lyrics/spicy/Animator/Lyrics/LyricsAnimator';
import { IsLetterCapable } from '../../utils/lyrics/spicy/Animator/Shared';
import { DEFAULT_LYRIC_LEAD_SEC, groupWordsIntoClusters } from './lyricsMenuUtils';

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
        const clusterStartMs = cluster[0].startTime * 1000;
        const clusterEndMs = cluster[cluster.length - 1].endTime * 1000;
        const clusterDurationMs = Math.max(0, clusterEndMs - clusterStartMs);
        const totalChars = cluster.reduce((sum, w) => sum + Array.from(w.text).length, 0);
        const useFlameGroup =
          !isBg &&
          IsLetterCapable(totalChars, clusterDurationMs, isBg) &&
          cluster.every((w) => Array.from(w.text).length > 0);
        const flameGroupId = useFlameGroup && cluster.length > 1 ? `${keyPrefix}_fg_${cIdx}` : undefined;

        const rendered = cluster.map((word) => {
          const wKey = `${keyPrefix}_${globalIdx++}`;
          const startMs = word.startTime * 1000;
          const endMs = Math.max(startMs + 40, word.endTime * 1000);
          const chars = Array.from(word.text);
          const shouldSplit =
            useFlameGroup || (!isBg && IsLetterCapable(chars.length, endMs - startMs, isBg));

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
                className="sl-letterGroup"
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
              className={`sl-word ${isBg ? 'sl-bg-word' : ''}`}
            >
              {word.text}
            </span>
          );
        });

        return (
          <React.Fragment key={`${keyPrefix}_cl_${cIdx}`}>
            {cluster.length > 1 ? (
              <span className="sl-word-cluster">{rendered}</span>
            ) : (
              rendered[0]
            )}
            {!isLastCluster && <span className="sl-word-spacer" aria-hidden="true" />}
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
  const storeTime = usePlaybackTime();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const entryRefs = useRef<Array<HTMLElement | null>>([]);
  const userScrollingUntilRef = useRef<number>(0);
  const manualScrollTimerRef = useRef<number | null>(null);
  const scrollAnimRafRef = useRef<number | null>(null);
  const lastFocusedEntryRef = useRef<number>(-1);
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

  const animateScrollToTarget = useCallback(
    (targetTop: number) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      cancelSmoothScroll();

      const startTop = container.scrollTop;
      const delta = targetTop - startTop;
      if (Math.abs(delta) < 1.5) {
        container.scrollTop = targetTop;
        return;
      }

      const durationMs = Math.min(580, Math.max(280, Math.abs(delta) * 0.68));
      const startTime = performance.now();

      const step = (now: number) => {
        if (Date.now() < userScrollingUntilRef.current) {
          scrollAnimRafRef.current = null;
          return;
        }
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - t, 4);
        container.scrollTop = startTop + delta * eased;
        if (t < 1) {
          scrollAnimRafRef.current = window.requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = null;
        }
      };

      scrollAnimRafRef.current = window.requestAnimationFrame(step);
    },
    [cancelSmoothScroll]
  );

  const scrollEntryToFocus = useCallback(
    (entryIdx: number, immediate = false) => {
      if (entryIdx < 0) return;
      if (!immediate && Date.now() < userScrollingUntilRef.current) return;
      const container = scrollContainerRef.current;
      const targetEl = entryRefs.current[entryIdx];
      if (!container || !targetEl || container.clientHeight === 0) return;

      const containerRect = container.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const targetCenter =
        targetRect.top - containerRect.top + container.scrollTop + targetRect.height / 2;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      // Spicy Lyrics centers the active line slightly above midpoint (~38-40% viewport height)
      const focalRatio = fullscreenMode ? 0.41 : 0.37;
      const targetScrollTop = Math.max(
        0,
        Math.min(maxScroll, targetCenter - container.clientHeight * focalRatio)
      );

      if (immediate) {
        cancelSmoothScroll();
        container.scrollTop = targetScrollTop;
      } else {
        animateScrollToTarget(targetScrollTop);
      }
    },
    [animateScrollToTarget, cancelSmoothScroll, fullscreenMode]
  );

  // Bind rendered DOM elements into Spicy Lyrics' LyricsObject whenever track/lines/romanization changes
  useEffect(() => {
    clearSpicyAnimatorCaches();
    bindRenderedLinesToLyricsObject(lyric, lineMetaList, entryRefs.current);
    setBlurringLastLine(null);

    const baseTime = audioRef?.current ? audioRef.current.currentTime : storeTime;
    const posMs = getEffectiveTimeMs(baseTime);
    Lyrics.TimeSetter(posMs);
    const focusIdx = Lyrics.Animate(posMs);
    lastFocusedEntryRef.current = focusIdx;

    if (!isPlain && focusIdx >= 0 && Date.now() >= userScrollingUntilRef.current) {
      requestAnimationFrame(() => scrollEntryToFocus(focusIdx, true));
    }

    return () => {
      ClearLyricsContentArrays();
      clearSpicyAnimatorCaches();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, lyric, lineMetaList, showRomanization]);

  // Reset scroll state cleanly on track switch
  useEffect(() => {
    cancelSmoothScroll();
    lastFocusedEntryRef.current = -1;
    userScrollingUntilRef.current = 0;
    setIsUserReading(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [trackId, cancelSmoothScroll]);

  // Sync on store time updates (seeking while paused, initial load, offset change)
  useEffect(() => {
    if (isPlain) return;
    const baseTime = audioRef?.current ? audioRef.current.currentTime : storeTime;
    const posMs = getEffectiveTimeMs(baseTime);
    Lyrics.TimeSetter(posMs);
    const focusIdx = Lyrics.Animate(posMs);
    if (focusIdx >= 0 && focusIdx !== lastFocusedEntryRef.current) {
      lastFocusedEntryRef.current = focusIdx;
      scrollEntryToFocus(focusIdx);
    }
  }, [storeTime, isPlaying, isPlain, audioRef, getEffectiveTimeMs, scrollEntryToFocus]);

  // Primary 60/120fps Spicy Lyrics rAF animation loop (zero React re-renders)
  useEffect(() => {
    if (!isPlaying || !audioRef?.current || isPlain) return;

    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        const posMs = getEffectiveTimeMs(el.currentTime);
        Lyrics.TimeSetter(posMs);
        const focusIdx = Lyrics.Animate(posMs);
        if (focusIdx >= 0 && focusIdx !== lastFocusedEntryRef.current) {
          lastFocusedEntryRef.current = focusIdx;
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
      setIsUserReading(false);
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
        manualScrollTimerRef.current = null;
      }
      onSeek(Math.max(0, startTimeSec + lyric.offsetMs / 1000));
    },
    [onSeek, lyric.offsetMs]
  );

  const handleManualScrollIntent = useCallback(() => {
    cancelSmoothScroll();
    userScrollingUntilRef.current = Date.now() + 4500;
    setIsUserReading(true);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      if (Date.now() >= userScrollingUntilRef.current - 50) {
        setIsUserReading(false);
      }
      manualScrollTimerRef.current = null;
    }, 4550);
  }, [cancelSmoothScroll]);

  const snapBackToActiveLine = useCallback(() => {
    userScrollingUntilRef.current = 0;
    setIsUserReading(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
    if (lastFocusedEntryRef.current >= 0) {
      scrollEntryToFocus(lastFocusedEntryRef.current);
    }
  }, [scrollEntryToFocus]);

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
      {isUserReading && lastFocusedEntryRef.current >= 0 && !isPlain && (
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
        onWheel={handleManualScrollIntent}
        onTouchStart={handleManualScrollIntent}
        onTouchMove={handleManualScrollIntent}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          handleManualScrollIntent();
        }}
        className={`ev-scroll sl-lyrics-content min-h-0 flex-1 overflow-y-auto overflow-x-hidden touch-pan-y ${
          isPlain ? 'sl-lyrics-content--static' : ''
        } ${isUserReading ? 'sl-lyrics-content--reading' : ''} ${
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
              ? 'space-y-6 py-[32vh] sm:space-y-7'
              : compact
                ? 'space-y-4 py-14'
                : 'space-y-5 py-[24vh]'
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
              <button
                key={entry.id}
                ref={(el) => {
                  entryRefs.current[idx] = el;
                }}
                type="button"
                disabled={!isSeekable}
                onClick={() => {
                  if (isSeekable) seekWordTo(line.startTime);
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
                  <div className={`sl-romanized-row ${romTextSizeClass}`}>
                    {line.romanized ||
                      romWords
                        .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                        .join('')
                        .trim()}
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
                  <div className={`sl-romanized-row ${bgRomTextSizeClass}`}>
                    {line.backgroundRomanized ||
                      bgRomWords
                        .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                        .join('')
                        .trim()}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
