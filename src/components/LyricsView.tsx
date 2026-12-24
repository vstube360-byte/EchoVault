import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Globe,
  Languages,
  Loader2,
  Maximize2,
  Minus,
  MoreHorizontal,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { LyricLine, LyricRecord, LyricsSourceId, LyricWord, TrackRecord } from '../types/music';
import {
  downloadLyricsFile,
  ensureStructuredLyricRecord,
  LyricDownloadFormat,
} from '../utils/lyricsParser';
import { getLyricsSourceLabel, LYRICS_SOURCES } from '../utils/onlineLyrics';
import {
  alignRomanizedWords,
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from '../utils/romanize';
import { usePlaybackTime } from '../utils/backgroundStore';

interface LyricsViewProps {
  track: TrackRecord;
  lyric: LyricRecord | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying?: boolean;
  isFetchingOnlineLyrics?: boolean;
  fetchingSourceLabel?: string | null;
  defaultLyricsSource?: LyricsSourceId;
  failedSources?: LyricsSourceId[];
  onSeek: (time: number) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  onOpenFullscreenLyrics?: () => void;
  compact?: boolean;
  cinemaMode?: boolean;
  fullscreenMode?: boolean;
}

const DEFAULT_LYRIC_LEAD_SEC = 0.28;

interface MenuAnchor {
  top: number;
  left: number;
  openUp: boolean;
}

function computeMenuPosition(
  triggerEl: HTMLElement | null,
  menuWidth: number,
  estimatedHeight: number
): MenuAnchor | null {
  if (!triggerEl) return null;
  const rect = triggerEl.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 16;
  const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight + 16;
  const left = Math.max(
    12,
    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12)
  );
  const top = openUp
    ? Math.max(12, rect.top - 8)
    : Math.min(window.innerHeight - 16, rect.bottom + 8);
  return { top, left, openUp };
}

interface SyncedLyricsListProps {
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

function groupWordsIntoClusters(words: LyricWord[]): LyricWord[][] {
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
 * Isolated scrollable lyrics list that subscribes to high-frequency playback time.
 * Keeping time updates inside this child prevents the toolbar, source selector,
 * and action buttons from re-rendering 20-30x/sec (which causes Safari to drop taps).
 */
const SyncedLyricsList: React.FC<SyncedLyricsListProps> = React.memo(({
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
  textPrimary,
  textMuted,
}) => {
  const storeTime = usePlaybackTime();
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const userScrollingUntilRef = useRef<number>(0);
  const manualScrollTimerRef = useRef<number | null>(null);

  const [isUserReading, setIsUserReading] = useState(false);
  const [liveTime, setLiveTime] = useState(storeTime);
  const scrollAnimRafRef = useRef<number | null>(null);

  useEffect(() => {
    setLiveTime(storeTime);
  }, [storeTime, trackId]);

  useEffect(() => {
    if (!isPlaying || !audioRef?.current || lyric.syncMode === 'plain') {
      return;
    }

    // Silky ~42fps word/syllable karaoke spotlight sweep across main, background & romanized tracks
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
  }, [isPlaying, audioRef, lyric.syncMode, trackId]);

  const effectiveTime = useMemo(() => {
    const baseTime = isPlaying && audioRef?.current ? liveTime : storeTime;
    return baseTime + DEFAULT_LYRIC_LEAD_SEC - lyric.offsetMs / 1000;
  }, [isPlaying, audioRef, liveTime, storeTime, lyric.offsetMs]);

  const seekWordTo = useCallback(
    (startTime: number) => {
      userScrollingUntilRef.current = 0;
      setIsUserReading(false);
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
        manualScrollTimerRef.current = null;
      }
      onSeek(Math.max(0, startTime + lyric.offsetMs / 1000));
    },
    [onSeek, lyric.offsetMs]
  );

  const renderAnimatedWordTrack = useCallback(
    (
      keyPrefix: string,
      words: LyricWord[],
      trackActive: boolean,
      options: {
        isPrimaryMain: boolean;
        dimClass: string;
      }
    ) => {
      const clusters = groupWordsIntoClusters(words);
      let globalWordIdx = 0;

      return (
        <span className="inline-flex flex-wrap items-baseline gap-x-[0.28em] gap-y-1">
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
                    className={`${options.dimClass} transition-opacity duration-200`}
                  >
                    {word.text}
                  </span>
                );
              }

              const pct = Math.round(progress * 100);
              // Current word on beat -> BRIGHT spotlight; words before -> DIM; upcoming words -> DIM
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
                ? options.isPrimaryMain
                  ? 'drop-shadow(0 0 13px var(--ev-word-glow))'
                  : 'drop-shadow(0 0 8px var(--ev-word-glow))'
                : 'none';

              const liftTransform = isWordCurrent
                ? options.isPrimaryMain
                  ? 'translate3d(0, -2.5px, 0) scale(1.05)'
                  : 'translate3d(0, -1.5px, 0) scale(1.03)'
                : 'translate3d(0, 0px, 0) scale(1)';

              return (
                <span
                  key={tokenKey}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    seekWordTo(word.startTime);
                  }}
                  className="ev-word-fill inline-block"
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
    },
    [effectiveTime, seekWordTo]
  );

  const activeLineIndex = useMemo(() => {
    if (lyric.syncMode === 'plain') return -1;
    let idx = -1;
    for (let i = 0; i < lyric.lines.length; i++) {
      const line = lyric.lines[i];
      if (line.startTime >= 0 && effectiveTime >= line.startTime) {
        idx = i;
      }
    }
    return idx;
  }, [lyric.syncMode, lyric.lines, effectiveTime]);

  const interludeInfo = useMemo(() => {
    if (lyric.syncMode === 'plain' || lyric.lines.length === 0) return null;
    const firstStart = lyric.lines[0].startTime;
    if (activeLineIndex === -1 && firstStart > 1.2 && effectiveTime < firstStart) {
      return {
        afterIndex: -1,
        progress: Math.min(1, Math.max(0, effectiveTime / firstStart)),
      };
    }
    if (activeLineIndex >= 0 && activeLineIndex < lyric.lines.length - 1) {
      const cur = lyric.lines[activeLineIndex];
      const next = lyric.lines[activeLineIndex + 1];
      const gap = next.startTime - cur.endTime;
      if (gap >= 2.2 && effectiveTime > cur.endTime + 0.15 && effectiveTime < next.startTime) {
        return {
          afterIndex: activeLineIndex,
          progress: Math.min(1, Math.max(0, (effectiveTime - cur.endTime) / gap)),
        };
      }
    }
    return null;
  }, [lyric.syncMode, lyric.lines, activeLineIndex, effectiveTime]);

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

      const durationMs = Math.min(540, Math.max(280, Math.abs(delta) * 0.65));
      const startTime = performance.now();

      const step = (now: number) => {
        if (Date.now() < userScrollingUntilRef.current) {
          scrollAnimRafRef.current = null;
          return;
        }
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / durationMs);
        // Smooth quintic ease-out camera glide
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

  useEffect(() => {
    cancelSmoothScroll();
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    userScrollingUntilRef.current = 0;
    setIsUserReading(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
  }, [trackId, cancelSmoothScroll]);

  useEffect(() => {
    return () => {
      cancelSmoothScroll();
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
      }
    };
  }, [cancelSmoothScroll]);

  useEffect(() => {
    if (activeLineIndex < 0) return;
    if (Date.now() < userScrollingUntilRef.current) return;

    const container = scrollContainerRef.current;
    const activeEl = lineRefs.current[activeLineIndex];
    if (!container || !activeEl || container.clientHeight === 0) return;

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const activeCenter =
      activeRect.top - containerRect.top + container.scrollTop + activeRect.height / 2;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    // Focal point sits slightly above middle (~39%) so upcoming lines have clean breathing room
    const focalOffset = container.clientHeight * 0.39;
    const targetScrollTop = Math.max(
      0,
      Math.min(maxScroll, activeCenter - focalOffset)
    );

    animateScrollToTarget(targetScrollTop);
  }, [activeLineIndex, isUserReading, lyric.updatedAt, trackId, animateScrollToTarget]);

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
  }, []);

  const renderInterlude = (progress: number) => (
    <div
      className="flex items-center gap-3 px-4 py-3"
      aria-label="Instrumental interlude"
    >
      <div className="flex items-center gap-2">
        {[0, 1, 2].map((dotIdx) => {
          const threshold = (dotIdx + 1) / 3;
          const filled = progress >= threshold - 0.16;
          return (
            <span
              key={dotIdx}
              className="ev-interlude-dot h-2.5 w-2.5 rounded-full bg-ev-accent transition-opacity duration-300"
              style={{
                animationDelay: `${dotIdx * 0.22}s`,
                opacity: filled ? 1 : 0.32,
              }}
            />
          );
        })}
      </div>
      <div className="h-[2px] w-20 overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-ev-accent transition-[width] duration-150"
          style={{ width: `${Math.round(progress * 100)}%` }}
        />
      </div>
    </div>
  );

  return (
    <div className="relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
      {isUserReading && activeLineIndex >= 0 && lyric.syncMode !== 'plain' && (
        <button
          type="button"
          onClick={snapBackToActiveLine}
          className="absolute right-3 top-3 z-20 flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-3 py-1 text-[11px] font-medium text-white shadow-lg backdrop-blur-md transition-transform hover:scale-105"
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
        onPointerDown={handleManualScrollIntent}
        className={`ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y ${
          lyric.syncMode !== 'plain' ? 'ev-lyrics-mask' : ''
        } ${
          fullscreenMode
            ? 'px-3 py-12 sm:px-6 space-y-5 sm:space-y-6'
            : 'px-1.5 py-8 space-y-3'
        }`}
      >
        {interludeInfo?.afterIndex === -1 && renderInterlude(interludeInfo.progress)}

        {lyric.lines.map((line, idx) => {
          const isActive = idx === activeLineIndex;
          const isPast = activeLineIndex !== -1 && idx < activeLineIndex;
          const distance = activeLineIndex === -1 ? 0 : Math.abs(idx - activeLineIndex);
          const isSeekable = lyric.syncMode !== 'plain' && line.startTime >= 0;

          const mainWords = line.words && line.words.length > 0 ? line.words : null;
          const bgWords =
            line.backgroundWords && line.backgroundWords.length > 0 ? line.backgroundWords : null;
          const romWords = romanizedWordsMap[line.id];
          const bgRomWords = bgRomanizedWordsMap[line.id];

          const mainStart = mainWords ? mainWords[0].startTime : line.startTime;
          const mainEnd = mainWords ? mainWords[mainWords.length - 1].endTime : line.endTime;
          const bgStart =
            line.backgroundStartTime ?? (bgWords ? bgWords[0].startTime : line.startTime);
          const bgEnd =
            line.backgroundEndTime ?? (bgWords ? bgWords[bgWords.length - 1].endTime : line.endTime);

          // Main vocal & background vocal animate independently in real time on their own timestamp spans
          const isMainTrackActive =
            isSeekable &&
            (isActive || (effectiveTime >= mainStart && effectiveTime <= mainEnd + 0.08));
          const isBgTrackActive =
            isSeekable &&
            Boolean(bgWords) &&
            (isActive || (effectiveTime >= bgStart && effectiveTime <= bgEnd + 0.08));
          const hasAnyVocalSingingNow = isMainTrackActive || isBgTrackActive;

          const lineOpacity =
            lyric.syncMode === 'plain'
              ? line.isBackgroundOnly
                ? 0.72
                : 0.92
              : isActive
                ? 1
                : hasAnyVocalSingingNow
                  ? 0.88
                  : isUserReading
                    ? 0.86
                    : distance === 1
                      ? 0.62
                      : distance === 2
                        ? 0.36
                        : 0.22;

          const depthBlur =
            lyric.syncMode === 'plain' ||
            isActive ||
            hasAnyVocalSingingNow ||
            isUserReading ||
            activeLineIndex === -1
              ? 'blur(0px)'
              : distance === 1
                ? 'blur(0px)'
                : distance === 2
                  ? 'blur(0.45px)'
                  : 'blur(0.95px)';

          const effectiveSpanEnd = Math.max(line.endTime, bgEnd);
          const lineDur = Math.max(0.25, effectiveSpanEnd - line.startTime);
          const lineProgress = isActive
            ? Math.min(1, Math.max(0, (effectiveTime - line.startTime) / lineDur))
            : isPast
              ? 1
              : 0;

          const mainTextSizeClass = line.isBackgroundOnly
            ? fullscreenMode
              ? 'text-[19px] sm:text-[24px] lg:text-[28px]'
              : compact
                ? 'text-[14.5px] sm:text-[16px]'
                : 'text-[17px] md:text-[21px]'
            : fullscreenMode
              ? 'text-[27px] sm:text-[36px] lg:text-[44px]'
              : compact
                ? 'text-[19px] sm:text-[21px]'
                : 'text-[24px] md:text-[30px]';

          const bgTextSizeClass = fullscreenMode
            ? 'text-[17px] sm:text-[21px] lg:text-[25px]'
            : compact
              ? 'text-[13.5px] sm:text-[15px]'
              : 'text-[16px] md:text-[19px]';

          const romTextSizeClass = fullscreenMode
            ? 'text-[14.5px] sm:text-[16.5px] lg:text-[18.5px]'
            : compact
              ? 'text-[12px] sm:text-[13px]'
              : 'text-[13.5px] md:text-[15.5px]';

          const bgRomTextSizeClass = fullscreenMode
            ? 'text-[12.5px] sm:text-[14px] lg:text-[15.5px]'
            : compact
              ? 'text-[11px] sm:text-[11.5px]'
              : 'text-[12px] md:text-[13.5px]';

          return (
            <React.Fragment key={line.id}>
              <button
                ref={(el) => {
                  lineRefs.current[idx] = el;
                }}
                type="button"
                disabled={!isSeekable}
                style={{
                  opacity: lineOpacity,
                  filter: depthBlur,
                  transform: isActive
                    ? fullscreenMode
                      ? 'scale(1.035) translate3d(6px, 0, 0)'
                      : 'scale(1.024) translate3d(3px, 0, 0)'
                    : 'scale(0.988) translate3d(0px, 0, 0)',
                  transformOrigin: 'left center',
                }}
                onClick={() => {
                  if (isSeekable) {
                    seekWordTo(line.startTime);
                  }
                }}
                className={`ev-lyric-line group relative block w-full overflow-hidden rounded-2xl px-4 py-3 text-left touch-pan-y ${
                  isSeekable ? 'cursor-pointer hover:opacity-100' : 'cursor-default'
                } ${
                  isActive
                    ? cinemaMode
                      ? 'ev-lyric-active-glow bg-white/[0.065]'
                      : 'ev-lyric-active-glow bg-ev-accent/[0.095]'
                    : cinemaMode
                      ? 'hover:bg-white/[0.04]'
                      : 'hover:bg-ev-hover'
                }`}
              >
                {/* Left kinetic focus accent bar on active line */}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-3 left-1.5 top-3 w-[3px] rounded-full bg-ev-accent transition-opacity duration-300"
                    style={{ boxShadow: '0 0 10px var(--ev-word-glow)' }}
                  />
                )}

                {/* 1. Main Vocal: Large, bold primary text */}
                <div
                  className={`font-display leading-[1.28] tracking-[-0.015em] ${mainTextSizeClass} ${
                    line.isBackgroundOnly
                      ? isActive
                        ? 'pl-1.5 font-semibold opacity-85'
                        : 'font-medium opacity-70'
                      : isActive
                        ? 'pl-1.5 font-bold'
                        : 'font-semibold'
                  }`}
                >
                  {mainWords ? (
                    renderAnimatedWordTrack(`${line.id}_m`, mainWords, isMainTrackActive, {
                      isPrimaryMain: !line.isBackgroundOnly,
                      dimClass: line.isBackgroundOnly ? textMuted : textPrimary,
                    })
                  ) : isMainTrackActive ? (
                    <span
                      className="ev-word-fill inline"
                      style={{
                        backgroundImage: `linear-gradient(90deg, var(--ev-word-past) 0%, var(--ev-word-past) ${Math.max(
                          0,
                          Math.round(lineProgress * 100) - 24
                        )}%, var(--ev-word-lit) ${Math.round(
                          lineProgress * 100
                        )}%, var(--ev-word-dim) ${Math.min(
                          100,
                          Math.round(lineProgress * 100) + 18
                        )}%, var(--ev-word-dim) 100%)`,
                        filter: 'drop-shadow(0 0 10px var(--ev-word-glow))',
                      }}
                    >
                      {line.text}
                    </span>
                  ) : (
                    <span className={line.isBackgroundOnly ? textMuted : textPrimary}>
                      {line.text}
                    </span>
                  )}
                </div>

                {/* Main Vocal Romanization (animated word-by-word directly underneath) */}
                {showRomanization && romWords && romWords.length > 0 && (
                  <div
                    className={`mt-1 leading-snug tracking-[0.01em] ${romTextSizeClass} ${
                      isActive ? 'pl-1.5 font-medium' : 'font-normal opacity-75'
                    }`}
                  >
                    {isSeekable ? (
                      renderAnimatedWordTrack(`${line.id}_mr`, romWords, isMainTrackActive, {
                        isPrimaryMain: false,
                        dimClass: cinemaMode ? 'text-[#B5B9C4]' : 'text-ev-muted',
                      })
                    ) : (
                      <span className={cinemaMode ? 'text-[#B5B9C4]' : 'text-ev-muted'}>
                        {line.romanized}
                      </span>
                    )}
                  </div>
                )}

                {/* 2. Secondary Text (Background Vocals): Smaller, slightly dimmed, independently animated */}
                {(bgWords || line.backgroundText) && (
                  <div
                    className={`font-display mt-1.5 leading-[1.34] tracking-[-0.005em] ${bgTextSizeClass} ${
                      isActive || isBgTrackActive
                        ? 'pl-1.5 font-medium opacity-85'
                        : 'font-normal opacity-70'
                    }`}
                  >
                    {bgWords ? (
                      renderAnimatedWordTrack(`${line.id}_bg`, bgWords, isBgTrackActive, {
                        isPrimaryMain: false,
                        dimClass: textMuted,
                      })
                    ) : (
                      <span className={textMuted}>{line.backgroundText}</span>
                    )}
                  </div>
                )}

                {/* Background Vocal Romanization (animated word-by-word on background vocal timing) */}
                {showRomanization && bgRomWords && bgRomWords.length > 0 && (
                  <div
                    className={`mt-0.5 leading-snug tracking-[0.01em] ${bgRomTextSizeClass} ${
                      isActive || isBgTrackActive ? 'pl-1.5 font-normal opacity-80' : 'opacity-65'
                    }`}
                  >
                    {isSeekable ? (
                      renderAnimatedWordTrack(`${line.id}_bgr`, bgRomWords, isBgTrackActive, {
                        isPrimaryMain: false,
                        dimClass: cinemaMode ? 'text-[#9DA2AF]' : 'text-ev-muted',
                      })
                    ) : (
                      <span className={cinemaMode ? 'text-[#9DA2AF]' : 'text-ev-muted'}>
                        {line.backgroundRomanized}
                      </span>
                    )}
                  </div>
                )}

                {/* Subtle progress sweep along bottom edge of active line */}
                {isActive && lyric.syncMode !== 'plain' && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-ev-accent/70 transition-[width] duration-75"
                    style={{ width: `${Math.max(4, Math.round(lineProgress * 100))}%` }}
                  />
                )}
              </button>

              {interludeInfo?.afterIndex === idx && renderInterlude(interludeInfo.progress)}
            </React.Fragment>
          );
        })}
        <div className="h-28" aria-hidden="true" />
      </div>
    </div>
  );
});

export const LyricsView: React.FC<LyricsViewProps> = React.memo(({
  track,
  lyric,
  audioRef,
  isPlaying = false,
  isFetchingOnlineLyrics = false,
  fetchingSourceLabel = null,
  defaultLyricsSource = 'lrclib',
  failedSources = [],
  onSeek,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenFullscreenLyrics,
  compact = false,
  cinemaMode = false,
  fullscreenMode = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceTriggerRef = useRef<HTMLButtonElement>(null);
  const downloadTriggerRef = useRef<HTMLButtonElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);

  const [sourceMenuAnchor, setSourceMenuAnchor] = useState<MenuAnchor | null>(null);
  const [downloadMenuAnchor, setDownloadMenuAnchor] = useState<MenuAnchor | null>(null);
  const [moreMenuAnchor, setMoreMenuAnchor] = useState<MenuAnchor | null>(null);
  const [showOffsetBar, setShowOffsetBar] = useState(false);

  const [showRomanization, setShowRomanization] = useState<boolean>(() => {
    try {
      return localStorage.getItem('echovault_romanize_v1') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    setSourceMenuAnchor(null);
    setDownloadMenuAnchor(null);
    setMoreMenuAnchor(null);
    setShowOffsetBar(false);
  }, [track.id]);

  useEffect(() => {
    if (!sourceMenuAnchor && !downloadMenuAnchor && !moreMenuAnchor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSourceMenuAnchor(null);
        setDownloadMenuAnchor(null);
        setMoreMenuAnchor(null);
      }
    };
    const onResize = () => {
      setSourceMenuAnchor(null);
      setDownloadMenuAnchor(null);
      setMoreMenuAnchor(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [sourceMenuAnchor, downloadMenuAnchor, moreMenuAnchor]);

  const toggleRomanization = () => {
    setShowRomanization((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('echovault_romanize_v1', String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );

  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(() => {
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
  }, [structuredLyric]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportLyricFile(file, track.id);
    }
    e.target.value = '';
  };

  const handleDownload = (format: LyricDownloadFormat) => {
    if (!lyric) return;
    downloadLyricsFile(lyric, track, format);
    setDownloadMenuAnchor(null);
  };

  const toggleSourceMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setDownloadMenuAnchor(null);
    setMoreMenuAnchor(null);
    if (sourceMenuAnchor) {
      setSourceMenuAnchor(null);
      return;
    }
    setSourceMenuAnchor(computeMenuPosition(sourceTriggerRef.current, 200, 260));
  };

  const toggleDownloadMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSourceMenuAnchor(null);
    setMoreMenuAnchor(null);
    if (downloadMenuAnchor) {
      setDownloadMenuAnchor(null);
      return;
    }
    setDownloadMenuAnchor(computeMenuPosition(downloadTriggerRef.current, 140, 180));
  };

  const toggleMoreMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSourceMenuAnchor(null);
    setDownloadMenuAnchor(null);
    if (moreMenuAnchor) {
      setMoreMenuAnchor(null);
      return;
    }
    setMoreMenuAnchor(computeMenuPosition(moreTriggerRef.current, 168, 220));
  };

  const isBlurredCinema = cinemaMode || fullscreenMode;
  const textPrimary = isBlurredCinema ? 'text-[#F5F3EE]' : 'text-ev-text';
  const textMuted = isBlurredCinema ? 'text-[#C8CBD4]' : 'text-ev-muted';
  const borderClass = isBlurredCinema ? 'border-white/[0.14]' : 'border-ev-border';
  const chipBg = isBlurredCinema
    ? 'border-white/15 bg-black/25 text-[#F5F3EE] hover:bg-white/[0.14]'
    : 'border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover';

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${isBlurredCinema ? 'ev-cinema-surface' : ''}`}>
      <input
        ref={fileInputRef}
        type="file"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Import lyric file"
      />

      {/* Minimal Single-Row Lyric Toolbar (never overflows or overlaps in narrow sidebars) */}
      <div
        className={`relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b pb-2.5 ${borderClass}`}
      >
        <div className={`flex min-w-0 shrink items-center gap-1.5 text-xs whitespace-nowrap ${textMuted}`}>
          <span className={`font-medium ${textPrimary}`}>Lyrics</span>
          {!compact && lyric?.syncMode === 'word' && (
            <>
              <span aria-hidden="true">·</span>
              <span>Word</span>
            </>
          )}
          {!compact && lyric?.syncMode === 'line' && (
            <>
              <span aria-hidden="true">·</span>
              <span>Synced</span>
            </>
          )}
        </div>

        <div className="relative flex min-w-0 flex-wrap items-center justify-end gap-1">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRomanization}
              aria-pressed={showRomanization}
              aria-label="Toggle romanization"
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${
                showRomanization
                  ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent hover:bg-ev-accent/25'
                  : chipBg
              }`}
              title="Romanize"
            >
              <Languages className="h-3.5 w-3.5" />
            </button>
          )}

          {lyric && lyric.syncMode !== 'plain' && (
            <button
              type="button"
              onClick={() => setShowOffsetBar((v) => !v)}
              aria-pressed={showOffsetBar}
              aria-label="Timing offset"
              title="Timing offset"
              className={`flex h-8 min-w-[32px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-lg border px-1.5 text-[11px] font-medium transition-colors sm:h-9 sm:min-w-[36px] sm:px-2 ${
                showOffsetBar || lyric.offsetMs !== 0
                  ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent'
                  : chipBg
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {lyric.offsetMs !== 0 && (
                <span className="font-mono-tabular">
                  {lyric.offsetMs > 0 ? `+${lyric.offsetMs}` : lyric.offsetMs}
                </span>
              )}
            </button>
          )}

          {/* Split Find + Source Picker */}
          <div className="relative flex shrink-0 items-center">
            <button
              type="button"
              disabled={isFetchingOnlineLyrics}
              onClick={() => onFetchOnlineLyrics(track)}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-l-lg bg-ev-accent px-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap sm:h-9 sm:px-2.5"
              title={`Find lyrics (${getLyricsSourceLabel(defaultLyricsSource)})`}
            >
              {isFetchingOnlineLyrics ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Globe className="h-3.5 w-3.5" />
              )}
              {!compact && (
                <span className="hidden sm:inline">
                  {isFetchingOnlineLyrics ? 'Finding…' : 'Find'}
                </span>
              )}
            </button>
            <button
              ref={sourceTriggerRef}
              type="button"
              disabled={isFetchingOnlineLyrics}
              onClick={toggleSourceMenu}
              aria-label="Lyrics source"
              aria-expanded={Boolean(sourceMenuAnchor)}
              aria-haspopup="menu"
              title="Sources"
              className="flex h-8 w-6 cursor-pointer items-center justify-center rounded-r-lg border-l border-black/15 bg-ev-accent text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:w-7"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${sourceMenuAnchor ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {!compact && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                aria-label="Import lyrics"
                title="Import"
              >
                <Upload className="h-3.5 w-3.5 text-ev-accent" />
              </button>

              <button
                type="button"
                onClick={onOpenSyncEditor}
                className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                aria-label="Edit lyrics"
                title="Edit"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-ev-accent" />
              </button>

              {lyric && (
                <>
                  <button
                    ref={downloadTriggerRef}
                    type="button"
                    onClick={toggleDownloadMenu}
                    className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                    aria-label="Download lyrics"
                    aria-expanded={Boolean(downloadMenuAnchor)}
                    aria-haspopup="menu"
                    title="Download"
                  >
                    <Download className="h-3.5 w-3.5 text-ev-accent" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveLyrics(track.id)}
                    className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:border-red-400/35 hover:bg-red-500/12 hover:text-red-400 ${chipBg}`}
                    aria-label="Remove lyrics"
                    title="Remove"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </>
          )}

          {onOpenFullscreenLyrics && !fullscreenMode && (
            <button
              type="button"
              onClick={onOpenFullscreenLyrics}
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${chipBg}`}
              aria-label="Fullscreen lyrics"
              title="Fullscreen"
            >
              <Maximize2 className="h-3.5 w-3.5 text-ev-accent" />
            </button>
          )}

          {compact && (
            <button
              ref={moreTriggerRef}
              type="button"
              onClick={toggleMoreMenu}
              aria-label="More lyric actions"
              aria-expanded={Boolean(moreMenuAnchor)}
              aria-haspopup="menu"
              title="More"
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${chipBg}`}
            >
              <MoreHorizontal className="h-3.5 w-3.5 text-ev-accent" />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Timing Offset Control (hidden by default to keep lyrics clean) */}
      {lyric && lyric.syncMode !== 'plain' && showOffsetBar && (
        <div
          className={`mt-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border px-3 py-1.5 ${
            cinemaMode ? 'border-white/[0.08] bg-black/25' : 'border-ev-border bg-ev-elevated/60'
          }`}
        >
          <span className={`text-xs ${textMuted}`}>Offset</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs - 200)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                cinemaMode
                  ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]'
                  : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="-200 ms"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className={`font-mono-tabular min-w-[66px] text-center text-xs font-medium ${textPrimary}`}>
              {lyric.offsetMs > 0 ? `+${lyric.offsetMs}` : lyric.offsetMs} ms
            </span>
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs + 200)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                cinemaMode
                  ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]'
                  : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="+200 ms"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {lyric.offsetMs !== 0 && (
              <button
                type="button"
                onClick={() => onUpdateOffset(track.id, 0)}
                className={`ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${textMuted} hover:bg-ev-hover`}
                aria-label="Reset offset"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Online Lookup Status */}
      {isFetchingOnlineLyrics && (
        <div className="mt-2.5 flex shrink-0 items-center gap-2 rounded-xl border border-ev-accent/35 bg-ev-accent/10 px-3 py-2 text-xs font-medium text-ev-accent">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>{fetchingSourceLabel ? `${fetchingSourceLabel}…` : 'Searching…'}</span>
        </div>
      )}

      {/* Lyrics Body */}
      {!structuredLyric || structuredLyric.lines.length === 0 ? (
        <div className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-2 py-5">
          <div className="mx-auto flex min-h-full max-w-xs flex-col items-center justify-center text-center">
            <div
              className={`mb-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${borderClass} ${
                cinemaMode ? 'bg-white/[0.05]' : 'bg-ev-elevated'
              }`}
            >
              <FileText className="h-5 w-5 text-ev-accent" />
            </div>
            <h4 className={`font-display text-base font-semibold ${textPrimary}`}>
              No lyrics
            </h4>
            {failedSources.length > 0 && (
              <p className={`mt-1 text-xs ${textMuted}`}>
                No match on {failedSources.map(getLyricsSourceLabel).join(', ')}
              </p>
            )}
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={isFetchingOnlineLyrics}
                onClick={() => onFetchOnlineLyrics(track)}
                className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-4 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                {isFetchingOnlineLyrics ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Globe className="h-4 w-4" />
                )}
                {isFetchingOnlineLyrics ? 'Finding…' : 'Find Lyrics'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`min-h-[42px] cursor-pointer rounded-xl border px-4 text-sm font-medium transition-colors whitespace-nowrap ${chipBg}`}
              >
                Import
              </button>
            </div>

            {/* Compact Source Picker */}
            <div className="mt-5 grid w-full grid-cols-2 gap-1.5 pb-4">
              {LYRICS_SOURCES.map((src) => {
                const isDefault = src.id === defaultLyricsSource;
                return (
                  <button
                    key={src.id}
                    type="button"
                    disabled={isFetchingOnlineLyrics}
                    onClick={() =>
                      onFetchOnlineLyrics(track, {
                        preferredSource: src.id,
                        sourceOnly: true,
                      })
                    }
                    className={`flex min-h-[40px] cursor-pointer items-center justify-center rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      isDefault
                        ? 'border-ev-accent/45 bg-ev-accent/12 text-ev-accent hover:bg-ev-accent/18'
                        : `${chipBg} ${textPrimary}`
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <SyncedLyricsList
          trackId={track.id}
          lyric={structuredLyric}
          audioRef={audioRef}
          isPlaying={isPlaying}
          showRomanization={showRomanization}
          romanizedWordsMap={romanizedWordsMap}
          bgRomanizedWordsMap={bgRomanizedWordsMap}
          onSeek={onSeek}
          compact={compact}
          cinemaMode={isBlurredCinema}
          fullscreenMode={fullscreenMode}
          textPrimary={textPrimary}
          textMuted={textMuted}
        />
      )}

      {/* Portaled Online Source Picker Menu (escapes Safari overflow-hidden / transform trapping) */}
      {typeof document !== 'undefined' &&
        sourceMenuAnchor &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[9990]"
              onClick={() => setSourceMenuAnchor(null)}
              aria-hidden="true"
            />
            <div
              role="menu"
              style={{
                top: sourceMenuAnchor.top,
                left: sourceMenuAnchor.left,
                transform: sourceMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[9991] max-h-[72dvh] w-[200px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              {LYRICS_SOURCES.map((src) => {
                const isDefault = src.id === defaultLyricsSource;
                const isCurrentLyricSource = lyric?.sourceId === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSourceMenuAnchor(null);
                      onFetchOnlineLyrics(track, {
                        preferredSource: src.id,
                        sourceOnly: true,
                      });
                    }}
                    className="flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                  >
                    <span className="truncate">
                      {src.label}
                      {isDefault && <span className="ml-1 text-[10px] text-ev-accent">· Default</span>}
                    </span>
                    {isCurrentLyricSource && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-ev-accent" />
                    )}
                  </button>
                );
              })}
              <div className="my-1 border-t border-ev-border" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSourceMenuAnchor(null);
                  onFetchOnlineLyrics(track, {
                    preferredSource: defaultLyricsSource,
                    sourceOnly: false,
                  });
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-accent transition-colors hover:bg-ev-hover"
              >
                <span>Auto</span>
                <Globe className="h-3.5 w-3.5" />
              </button>
            </div>
          </>,
          document.body
        )}

      {/* Portaled Download Lyrics Menu */}
      {typeof document !== 'undefined' &&
        downloadMenuAnchor &&
        lyric &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[9990]"
              onClick={() => setDownloadMenuAnchor(null)}
              aria-hidden="true"
            />
            <div
              role="menu"
              style={{
                top: downloadMenuAnchor.top,
                left: downloadMenuAnchor.left,
                transform: downloadMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[9991] max-h-[68dvh] w-[140px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              {(
                [
                  { fmt: 'lrc', label: 'LRC' },
                  { fmt: 'ttml', label: 'TTML' },
                  { fmt: 'srt', label: 'SRT' },
                  { fmt: 'txt', label: 'TXT' },
                ] as Array<{ fmt: LyricDownloadFormat; label: string }>
              ).map((opt) => (
                <button
                  key={opt.fmt}
                  type="button"
                  role="menuitem"
                  onClick={() => handleDownload(opt.fmt)}
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  <span>{opt.label}</span>
                  <Download className="h-3.5 w-3.5 text-ev-accent" />
                </button>
              ))}
            </div>
          </>,
          document.body
        )}

      {/* Portaled Compact More Actions Menu (keeps sidebar header single-line and overlap-free) */}
      {typeof document !== 'undefined' &&
        moreMenuAnchor &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[9990]"
              onClick={() => setMoreMenuAnchor(null)}
              aria-hidden="true"
            />
            <div
              role="menu"
              style={{
                top: moreMenuAnchor.top,
                left: moreMenuAnchor.left,
                transform: moreMenuAnchor.openUp ? 'translateY(-100%)' : undefined,
              }}
              onClick={(e) => e.stopPropagation()}
              className="ev-scroll fixed z-[9991] max-h-[68dvh] w-[168px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 text-ev-text shadow-2xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuAnchor(null);
                  fileInputRef.current?.click();
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <Upload className="h-3.5 w-3.5 text-ev-accent" />
                <span>Import</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuAnchor(null);
                  onOpenSyncEditor();
                }}
                className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-ev-accent" />
                <span>Edit</span>
              </button>
              {lyric && (
                <>
                  <div className="my-1 border-t border-ev-border" />
                  {(
                    [
                      { fmt: 'lrc', label: 'Save LRC' },
                      { fmt: 'ttml', label: 'Save TTML' },
                      { fmt: 'srt', label: 'Save SRT' },
                      { fmt: 'txt', label: 'Save TXT' },
                    ] as Array<{ fmt: LyricDownloadFormat; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.fmt}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuAnchor(null);
                        handleDownload(opt.fmt);
                      }}
                      className="flex min-h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Download className="h-3.5 w-3.5 text-ev-accent" />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-ev-border" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuAnchor(null);
                      onRemoveLyrics(track.id);
                    }}
                    className="flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-red-400 hover:bg-red-500/12"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
});
