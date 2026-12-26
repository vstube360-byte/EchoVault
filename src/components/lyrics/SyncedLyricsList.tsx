import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LyricRecord, LyricWord } from '../../types/music';
import { usePlaybackTime } from '../../utils/backgroundStore';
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

/**
 * Isolated scrollable lyrics list that subscribes to high-frequency playback time.
 * Keeping time updates inside this child prevents the toolbar, source selector,
 * and action buttons from re-rendering 20-30x/sec (which causes Safari to drop taps).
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
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-3 left-1.5 top-3 w-[3px] rounded-full bg-ev-accent transition-opacity duration-300"
                    style={{ boxShadow: '0 0 10px var(--ev-word-glow)' }}
                  />
                )}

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
