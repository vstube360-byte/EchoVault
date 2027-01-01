import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronUp,
  ListMusic,
  MicVocal,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BeatAnimationTrack, LyricRecord, LyricWord, RepeatMode, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { getPlaybackTimeSnapshot, subscribePlaybackTime, usePlaybackTime } from '../utils/backgroundStore';
import { ensureStructuredLyricRecord } from '../utils/lyricsParser';
import { ArtworkTile } from './ArtworkTile';
import { MiniCircularWaveIcon } from './CircularWaveVisualizer';
import {
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  getStoredShowRomanization,
  groupWordsIntoClusters,
  resolveActiveLyricState,
  subscribeShowRomanization,
} from './AnimatedLyricText';

interface MiniPlayerProps {
  track: TrackRecord | null;
  lyric?: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  isPlaying: boolean;
  visualizerOpen: boolean;
  floatingMiniPlayerOpen?: boolean;
  pauseLyricsAnimation?: boolean;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  inspectorOpen: boolean;
  inspectorMode: 'library' | 'queue';
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  hasActiveExtras?: boolean;
  sleepBadge?: string;
  onOpenPlaybackExtras?: () => void;
  onOpenNowPlaying: () => void;
  onOpenVisualizer: () => void;
  onToggleFloatingMiniPlayer?: () => void;
  onOpenFullscreenLyrics?: () => void;
  onToggleInspector: (mode: 'queue') => void;
}

/**
 * Isolated scrubber component so high-frequency playback time ticks never re-render
 * the entire MiniPlayer button tree, artwork, or lyrics strip (eliminates iOS lag).
 */
const MiniPlayerScrubber: React.FC<{
  duration: number;
  onSeek: (time: number) => void;
  compact?: boolean;
}> = React.memo(({ duration, onSeek, compact = false }) => {
  const currentTime = usePlaybackTime();
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className={`flex w-full items-center ${compact ? 'gap-2' : 'gap-2.5'}`}>
      <span
        className={`font-mono-tabular text-right text-ev-muted ${
          compact ? 'w-9 text-[10.5px]' : 'w-10 text-[11px]'
        }`}
      >
        {formatTime(currentTime)}
      </span>
      <input
        type="range"
        min={0}
        max={Math.max(1, duration)}
        step={0.1}
        value={Math.min(currentTime, duration || 1)}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        aria-label="Seek track position"
        className={`ev-slider flex-1 ${compact ? 'h-5' : 'h-4'}`}
        style={{
          backgroundImage: `linear-gradient(to right, var(--ev-accent) 0%, var(--ev-accent) ${progressPct}%, var(--ev-slider-track) ${progressPct}%, var(--ev-slider-track) 100%)`,
          backgroundSize: '100% 4px',
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center',
        }}
      />
      <span
        className={`font-mono-tabular text-ev-muted ${
          compact ? 'w-9 text-[10.5px]' : 'w-10 text-[11px]'
        }`}
      >
        {formatTime(duration)}
      </span>
    </div>
  );
});

interface DomWordSpanProps {
  words: LyricWord[];
  role: 'main' | 'bg' | 'rom' | 'bgRom';
  onWordClick: (startTime: number) => void;
}

const DomWordSpan: React.FC<DomWordSpanProps> = React.memo(({ words, role, onWordClick }) => {
  const clusters = useMemo(() => groupWordsIntoClusters(words), [words]);
  const roleClass =
    role === 'main'
      ? 'font-bold'
      : role === 'bg'
        ? 'ev-mp-word--bg font-semibold'
        : role === 'rom'
          ? 'ev-mp-word--rom font-medium'
          : 'ev-mp-word--bgRom font-medium';
  return (
    <span
      data-mp-track={role}
      className="relative inline-flex flex-nowrap items-baseline gap-x-[0.27em]"
    >
      {clusters.map((cluster, cIdx) => {
        const inner = cluster.map((word, wIdx) => (
          <span
            key={`${role}_${cIdx}_${wIdx}`}
            data-mp-word={role}
            data-start={word.startTime}
            data-end={Math.max(word.startTime + 0.05, word.endTime)}
            onClick={(ev) => {
              ev.stopPropagation();
              onWordClick(word.startTime);
            }}
            className={`ev-mp-word cursor-pointer ${roleClass}`}
          >
            {word.text}
          </span>
        ));
        if (cluster.length > 1) {
          return (
            <span key={`${role}_cl_${cIdx}`} className="inline-flex items-baseline whitespace-nowrap">
              {inner}
            </span>
          );
        }
        return inner[0];
      })}
    </span>
  );
});

interface MpSweepSpan {
  el: HTMLSpanElement;
  start: number;
  end: number;
  x: number;
  w: number;
  reach: number;
  lastGrad: number;
}

interface MpSweepTrack {
  spans: MpSweepSpan[];
  edges: number[];
  fade: number;
}

interface MpSweepCache {
  slotKey: string;
  showRom: boolean;
  containerW: number;
  tracks: MpSweepTrack[];
}

interface MiniPlayerLyricsStripProps {
  trackId: string;
  lyric: LyricRecord;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  paused?: boolean;
  onSeek: (time: number) => void;
  onOpenFullscreenLyrics?: () => void;
}

/**
 * Zero-rerender live-lyrics strip styled identically to SyncedLyricsList.
 * React only updates when the active line index changes (~once every few seconds);
 * word sweeps use the same continuous row-wide gradient edge formula as the main
 * lyrics (via --SLM_GradientPosition) with cached layout metrics and direct DOM updates.
 */
const MiniPlayerLyricsStrip: React.FC<MiniPlayerLyricsStripProps> = React.memo(({
  trackId,
  lyric,
  audioRef,
  isPlaying,
  paused = false,
  onSeek,
  onOpenFullscreenLyrics,
}) => {
  const structuredLyric = useMemo(() => ensureStructuredLyricRecord(lyric), [lyric]);
  const { romanizedWordsMap, bgRomanizedWordsMap } = useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );
  const trackHasRomanization = useMemo(
    () =>
      Object.keys(romanizedWordsMap).length > 0 ||
      Object.keys(bgRomanizedWordsMap).length > 0 ||
      structuredLyric.lines.some((l) => Boolean(l.romanized || l.backgroundRomanized)),
    [romanizedWordsMap, bgRomanizedWordsMap, structuredLyric.lines]
  );
  const [showRomanization, setShowRomanization] = useState<boolean>(() =>
    getStoredShowRomanization()
  );
  useEffect(() => subscribeShowRomanization(setShowRomanization), []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLSpanElement | null>(null);
  const slideDirRef = useRef<number>(1);
  const activeKeyRef = useRef<string>('');
  const prevLineIdxRef = useRef<number>(-1);
  const sweepCacheRef = useRef<MpSweepCache | null>(null);
  const mediaClockRef = useRef<{ mediaTime: number; perfNow: number; lastOut: number }>({
    mediaTime: 0,
    perfNow: 0,
    lastOut: 0,
  });

  const [slot, setSlot] = useState<{ activeLineIndex: number; isInterlude: boolean }>(() => {
    const base = audioRef.current ? audioRef.current.currentTime : getPlaybackTimeSnapshot();
    const eff = base + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000;
    const st = resolveActiveLyricState(structuredLyric, eff);
    return { activeLineIndex: st.activeLineIndex, isInterlude: st.isInterlude };
  });

  const currentSlotKey = `${trackId}|${slot.activeLineIndex}|${slot.isInterlude ? 1 : 0}`;
  // Track the currently rendered slot key so DOM lookups never hit an exiting sibling or a nulled ref
  const renderedSlotKeyRef = useRef<string>(currentSlotKey);
  renderedSlotKeyRef.current = currentSlotKey;
  const showRomRef = useRef<boolean>(showRomanization);
  showRomRef.current = showRomanization;

  const measureSlotTracks = React.useCallback((slotKey: string): MpSweepCache | null => {
    const root = rootRef.current;
    if (!root) return null;
    const candidates = root.querySelectorAll<HTMLElement>('[data-mp-slot]');
    let container: HTMLElement | null = null;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].dataset.mpSlot === slotKey) {
        container = candidates[i];
        break;
      }
    }
    if (!container) return null;

    const trackEls = container.querySelectorAll<HTMLElement>('[data-mp-track]');
    const tracks: MpSweepTrack[] = [];

    for (let t = 0; t < trackEls.length; t++) {
      const trackEl = trackEls[t];
      const wordEls = trackEl.querySelectorAll<HTMLSpanElement>('[data-mp-word]');
      if (wordEls.length === 0) continue;

      const fontPx = parseFloat(getComputedStyle(wordEls[0]).fontSize) || 14;
      const fadeEm = trackEl.dataset.mpTrack === 'rom' || trackEl.dataset.mpTrack === 'bgRom' ? 0.95 : 0.882;
      const fade = fontPx * fadeEm;
      const firstLeft = wordEls[0].offsetLeft;
      const spans: MpSweepSpan[] = [];

      for (let i = 0; i < wordEls.length; i++) {
        const el = wordEls[i];
        const start = Number(el.dataset.start);
        const end = Math.max(start + 0.05, Number(el.dataset.end));
        const textLen = (el.textContent ?? '').trim().length;
        const isRowEnd = i === wordEls.length - 1;
        // Exact match to RefreshedSweep.Reach so the feather glides naturally into the next word
        const reach = isRowEnd ? 1 : textLen <= 2 ? 0.5 : 0.25;
        spans.push({
          el,
          start,
          end,
          x: Math.max(0, el.offsetLeft - firstLeft),
          w: Math.max(1, el.offsetWidth),
          reach,
          lastGrad: NaN,
        });
      }

      tracks.push({
        spans,
        edges: new Array<number>(spans.length).fill(-Infinity),
        fade,
      });
    }

    const cache: MpSweepCache = {
      slotKey,
      showRom: showRomRef.current,
      containerW: root.clientWidth,
      tracks,
    };
    sweepCacheRef.current = cache;
    return cache;
  }, []);

  const paintWordElements = React.useCallback(
    (effectiveTime: number, targetSlotKey?: string) => {
      if (structuredLyric.syncMode !== 'word') return;
      const root = rootRef.current;
      if (!root) return;
      const key = targetSlotKey ?? renderedSlotKeyRef.current;
      let cache = sweepCacheRef.current;
      if (
        !cache ||
        cache.slotKey !== key ||
        cache.showRom !== showRomRef.current ||
        (cache.tracks.length > 0 && !cache.tracks[0].spans[0]?.el.isConnected)
      ) {
        cache = measureSlotTracks(key);
      }
      if (!cache || cache.tracks.length === 0) return;

      for (let t = 0; t < cache.tracks.length; t++) {
        const track = cache.tracks[t];
        const { spans, edges, fade } = track;
        const half = fade / 2;
        const lastIdx = spans.length - 1;

        let reached = -Infinity;
        let carried = -Infinity;
        for (let i = 0; i < spans.length; i++) {
          const s = spans[i];
          const startEdge = s.x - half;
          const from = i === 0 ? startEdge : Math.max(startEdge, carried);
          const to = Math.max(from, s.x + s.w + fade * s.reach - half);
          carried = to;

          let at = -Infinity;
          if (effectiveTime >= s.end) {
            at = to;
            const lit = s.x + s.w + half;
            if (i === lastIdx && to < lit) {
              at = to + (lit - to) * Math.min(1, (effectiveTime - s.end) / 0.5);
            }
          } else if (effectiveTime > s.start) {
            const share = (effectiveTime - s.start) / Math.max(0.001, s.end - s.start);
            at = from + (to - from) * share;
          }
          edges[i] = at;
          if (at > reached) reached = at;
        }

        let before = -Infinity;
        for (let i = 0; i < spans.length; i++) {
          const s = spans[i];
          const at = edges[i];
          if (effectiveTime >= s.end) edges[i] = reached;
          else if (effectiveTime <= s.start) edges[i] = before;
          if (at > before) before = at;
        }

        for (let i = 0; i < spans.length; i++) {
          const s = spans[i];
          const edge = edges[i];
          const grad =
            edge === -Infinity
              ? -50
              : Math.max(
                  -50,
                  Math.min(100, 100 - (150 * (s.w + half - (edge - s.x))) / (s.w + fade))
                );
          if (
            Number.isNaN(s.lastGrad) ||
            Math.abs(grad - s.lastGrad) >= 0.2 ||
            (grad === -50 && s.lastGrad !== -50) ||
            (grad === 100 && s.lastGrad !== 100)
          ) {
            s.lastGrad = grad;
            s.el.style.setProperty('--SLM_GradientPosition', `${grad.toFixed(2)}%`);
          }
        }
      }
    },
    [structuredLyric.syncMode, measureSlotTracks]
  );

  const paintDomAtTime = React.useCallback(
    (baseTimeSec: number) => {
      const effectiveTime = baseTimeSec + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000;
      const st = resolveActiveLyricState(structuredLyric, effectiveTime);
      const nextKey = `${trackId}|${st.activeLineIndex}|${st.isInterlude ? 1 : 0}`;
      if (nextKey !== activeKeyRef.current) {
        if (st.activeLineIndex >= 0 && prevLineIdxRef.current >= 0) {
          slideDirRef.current = st.activeLineIndex > prevLineIdxRef.current ? 1 : -1;
        }
        prevLineIdxRef.current = st.activeLineIndex;
        activeKeyRef.current = nextKey;
        sweepCacheRef.current = null;
        setSlot({ activeLineIndex: st.activeLineIndex, isInterlude: st.isInterlude });
      }

      if (progressBarRef.current) {
        const ratio =
          st.activeLine && !st.isInterlude && structuredLyric.syncMode !== 'plain'
            ? Math.max(0.02, Math.min(1, st.lineProgress))
            : 0;
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }

      // Only paint if the DOM slot for nextKey is already mounted (otherwise useLayoutEffect paints it on commit)
      paintWordElements(effectiveTime, nextKey);
    },
    [trackId, structuredLyric, paintWordElements]
  );

  // Immediately measure & paint the newly mounted active line before browser paint so words never flash
  React.useLayoutEffect(() => {
    sweepCacheRef.current = null;
    const base = audioRef.current ? audioRef.current.currentTime : getPlaybackTimeSnapshot();
    const effectiveTime = base + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000;
    paintWordElements(effectiveTime, currentSlotKey);
  }, [currentSlotKey, showRomanization, audioRef, structuredLyric.offsetMs, paintWordElements]);

  // Invalidate cached span geometry if the bar resizes (orientation change / split view)
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (sweepCacheRef.current && sweepCacheRef.current.containerW !== root.clientWidth) {
        sweepCacheRef.current = null;
      }
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  // Reset slot tracking only when track or lyric record changes
  useEffect(() => {
    activeKeyRef.current = '';
    prevLineIdxRef.current = -1;
    sweepCacheRef.current = null;
    const base = audioRef.current ? audioRef.current.currentTime : getPlaybackTimeSnapshot();
    mediaClockRef.current = {
      mediaTime: base,
      perfNow: performance.now(),
      lastOut: base,
    };
    paintDomAtTime(base);
  }, [trackId, structuredLyric, audioRef, paintDomAtTime]);

  // Sync on store time updates (seeking while paused, initial load, resuming from overlay)
  useEffect(() => {
    if (paused) return;
    const base = audioRef.current ? audioRef.current.currentTime : getPlaybackTimeSnapshot();
    mediaClockRef.current = { mediaTime: base, perfNow: performance.now(), lastOut: base };
    paintDomAtTime(base);
    return subscribePlaybackTime(() => {
      const el = audioRef.current;
      const rawTime = el ? el.currentTime : getPlaybackTimeSnapshot();
      if (isPlaying && el && !el.paused && !el.ended) {
        // Avoid stepping backward on coarse timeupdate events while rAF owns smooth playback interpolation
        const clock = mediaClockRef.current;
        if (Math.abs(rawTime - clock.lastOut) > 0.14) {
          mediaClockRef.current = { mediaTime: rawTime, perfNow: performance.now(), lastOut: rawTime };
          paintDomAtTime(rawTime);
        }
        return;
      }
      mediaClockRef.current = { mediaTime: rawTime, perfNow: performance.now(), lastOut: rawTime };
      paintDomAtTime(rawTime);
    });
  }, [trackId, structuredLyric, audioRef, isPlaying, paused, paintDomAtTime]);

  // Smooth direct-DOM rAF loop with monotonic media-clock interpolation (zero backward micro-stutter)
  useEffect(() => {
    if (!isPlaying || paused || structuredLyric.syncMode === 'plain') return;
    const initTime = audioRef.current ? audioRef.current.currentTime : getPlaybackTimeSnapshot();
    mediaClockRef.current = { mediaTime: initTime, perfNow: performance.now(), lastOut: initTime };

    let rafId = 0;
    const tick = (now: number) => {
      const el = audioRef.current;
      const rawTime = el ? el.currentTime : getPlaybackTimeSnapshot();
      const clock = mediaClockRef.current;
      const rate = el?.playbackRate || 1;
      let smoothTime = rawTime;

      if (Math.abs(rawTime - clock.mediaTime) > 0.0005) {
        const isLargeJump = Math.abs(rawTime - clock.lastOut) > 0.14;
        clock.mediaTime = rawTime;
        clock.perfNow = now;
        // Keep forward motion monotonic when a coarse browser tick arrives slightly behind interpolated time
        smoothTime = !isLargeJump && rawTime < clock.lastOut ? clock.lastOut : rawTime;
      } else if (el && !el.paused && !el.ended) {
        const extraSec = Math.min(0.085, Math.max(0, (now - clock.perfNow) / 1000)) * rate;
        smoothTime = Math.max(clock.lastOut, rawTime + extraSec);
      }

      clock.lastOut = smoothTime;
      paintDomAtTime(smoothTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, paused, structuredLyric.syncMode, audioRef, paintDomAtTime]);

  const seekWordTo = React.useCallback(
    (startTime: number) => {
      onSeek(Math.max(0, startTime + structuredLyric.offsetMs / 1000));
    },
    [onSeek, structuredLyric.offsetMs]
  );

  const activeLine =
    slot.activeLineIndex >= 0 ? structuredLyric.lines[slot.activeLineIndex] ?? null : null;
  const mainWords = activeLine?.words && activeLine.words.length > 0 ? activeLine.words : null;
  const bgWords =
    activeLine?.backgroundWords && activeLine.backgroundWords.length > 0
      ? activeLine.backgroundWords
      : null;
  const romWords = activeLine ? romanizedWordsMap[activeLine.id] : undefined;
  const bgRomWords = activeLine ? bgRomanizedWordsMap[activeLine.id] : undefined;
  const useTallStrip = showRomanization && trackHasRomanization;
  const isWordMode = structuredLyric.syncMode === 'word';
  const slideDir = slideDirRef.current;

  const stripLineVariants = useMemo(
    () => ({
      enter: (dir: number) => ({
        opacity: 0,
        y: dir * 14,
        scale: 0.975,
      }),
      center: {
        opacity: 1,
        y: 0,
        scale: 1,
        transition: {
          y: { duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
          scale: { duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
          opacity: { duration: 0.24, ease: 'easeOut' as const },
        },
      },
      exit: (dir: number) => ({
        opacity: 0,
        y: dir * -12,
        scale: 0.975,
        transition: {
          y: { duration: 0.22, ease: [0.4, 0, 1, 1] as const },
          scale: { duration: 0.22, ease: [0.4, 0, 1, 1] as const },
          opacity: { duration: 0.16, ease: 'easeIn' as const },
        },
      }),
    }),
    []
  );

  return (
    <div
      ref={rootRef}
      role="button"
      tabIndex={0}
      onClick={onOpenFullscreenLyrics}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && onOpenFullscreenLyrics) {
          e.preventDefault();
          onOpenFullscreenLyrics();
        }
      }}
      aria-label="Open full-screen animated lyrics"
      className={`group relative flex w-full cursor-pointer items-center justify-center overflow-hidden border-b border-ev-border/70 bg-ev-bg/45 px-4 text-center transition-[height,background-color] duration-200 ease-out hover:bg-ev-hover/60 sm:px-6 ${
        useTallStrip ? 'h-[54px]' : 'h-[44px]'
      }`}
    >
      <div
        className="relative h-full w-full overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
          maskImage:
            'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
        }}
      >
        <AnimatePresence initial={false} custom={slideDir}>
          {slot.isInterlude ? (
            <motion.div
              key="mini-interlude"
              data-mp-slot={currentSlotKey}
              custom={slideDir}
              variants={stripLineVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-0 flex items-center justify-center gap-2 py-1 will-change-transform"
              aria-label="Instrumental interlude"
            >
              {[0, 1, 2].map((dot) => (
                <span
                  key={dot}
                  className="ev-interlude-dot h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: 'rgb(var(--sl-ink-rgb))',
                    animationDelay: `${dot * 0.2}s`,
                  }}
                />
              ))}
            </motion.div>
          ) : activeLine ? (
            <motion.div
              key={`${trackId}_strip_${activeLine.id}_${slot.activeLineIndex}`}
              data-mp-slot={currentSlotKey}
              custom={slideDir}
              variants={stripLineVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-0 flex max-w-full flex-col items-center justify-center leading-[1.32] will-change-transform"
            >
              <div className="flex max-w-full items-baseline justify-center gap-x-2.5 overflow-hidden px-1 py-0.5 text-ellipsis whitespace-nowrap">
                <span
                  className={`font-display text-[13.5px] leading-[1.32] tracking-[-0.018em] sm:text-[14.5px] ${
                    activeLine.isBackgroundOnly ? 'font-semibold' : 'font-bold'
                  }`}
                  style={{
                    color: `rgba(var(--sl-ink-rgb), ${
                      activeLine.isBackgroundOnly ? 0.6 : 0.96
                    })`,
                  }}
                >
                  {isWordMode && mainWords ? (
                    <DomWordSpan words={mainWords} role="main" onWordClick={seekWordTo} />
                  ) : (
                    <span>{activeLine.text}</span>
                  )}
                </span>

                {(bgWords || activeLine.backgroundText) && (
                  <span
                    className="font-display hidden truncate text-[11.5px] font-semibold tracking-[-0.018em] sm:inline"
                    style={{ color: 'rgba(var(--sl-ink-rgb), 0.6)' }}
                  >
                    {isWordMode && bgWords ? (
                      <DomWordSpan words={bgWords} role="bg" onWordClick={seekWordTo} />
                    ) : (
                      <span>{activeLine.backgroundText}</span>
                    )}
                  </span>
                )}
              </div>

              {showRomanization && (romWords?.length || bgRomWords?.length) ? (
                <div
                  className="flex max-w-full items-baseline justify-center gap-x-2 overflow-hidden px-1 pb-0.5 whitespace-nowrap font-sans text-[11px] font-medium tracking-[0.008em]"
                  style={{ color: 'rgba(var(--sl-ink-rgb), 0.78)' }}
                >
                  {romWords && romWords.length > 0 &&
                    (isWordMode ? (
                      <DomWordSpan words={romWords} role="rom" onWordClick={seekWordTo} />
                    ) : (
                      <span>
                        {activeLine.romanized ||
                          romWords
                            .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                            .join('')
                            .trim()}
                      </span>
                    ))}
                  {bgRomWords && bgRomWords.length > 0 &&
                    (isWordMode ? (
                      <DomWordSpan words={bgRomWords} role="bgRom" onWordClick={seekWordTo} />
                    ) : (
                      <span className="hidden truncate opacity-80 sm:inline">
                        {activeLine.backgroundRomanized ||
                          bgRomWords
                            .map((w) => (w.joinWithNext ? w.text : `${w.text} `))
                            .join('')
                            .trim()}
                      </span>
                    ))}
                </div>
              ) : null}
            </motion.div>
          ) : (
            <motion.span
              key="mini-waiting"
              data-mp-slot={currentSlotKey}
              custom={slideDir}
              variants={stripLineVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-0 flex items-center justify-center font-display text-[12px] font-semibold tracking-[-0.018em] will-change-transform"
              style={{ color: 'rgba(var(--sl-ink-rgb), 0.5)' }}
            >
              Lyrics
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {/* Subtle live line progress hairline updated imperatively via ref */}
      <span
        ref={progressBarRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] origin-left bg-ev-accent/70"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  );
});

export const MiniPlayer: React.FC<MiniPlayerProps> = React.memo(({
  track,
  lyric = null,
  audioRef,
  preloadedAnimation = null,
  isPlaying,
  visualizerOpen,
  floatingMiniPlayerOpen = false,
  pauseLyricsAnimation = false,
  duration,
  volume,
  isMuted,
  shuffle,
  repeatMode,
  inspectorOpen,
  inspectorMode,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  hasActiveExtras = false,
  sleepBadge,
  onOpenPlaybackExtras,
  onOpenNowPlaying,
  onOpenVisualizer,
  onToggleFloatingMiniPlayer,
  onOpenFullscreenLyrics,
  onToggleInspector,
}) => {
  const touchStartY = useRef<number | null>(null);

  if (!track) {
    return (
      <footer className="pb-safe-sm relative z-30 border-t border-ev-border bg-ev-sidebar px-5 pt-3 transition-colors duration-200">
        <div className="flex h-12 items-center justify-between text-xs text-ev-muted">
          <span>Select a track</span>
        </div>
      </footer>
    );
  }

  return (
    <footer
      onTouchStart={(e) => {
        touchStartY.current = e.touches[0].clientY;
      }}
      onTouchEnd={(e) => {
        if (touchStartY.current !== null) {
          const dy = touchStartY.current - e.changedTouches[0].clientY;
          if (dy > 36) onOpenNowPlaying();
          touchStartY.current = null;
        }
      }}
      className="pb-safe relative z-30 border-t border-ev-border bg-ev-sidebar select-none transition-colors duration-200"
    >
      {/* Slim Synchronized Animated Lyrics Strip (zero-rerender, unified style) */}
      {lyric && lyric.lines.length > 0 && (
        <MiniPlayerLyricsStrip
          trackId={track.id}
          lyric={lyric}
          audioRef={audioRef}
          isPlaying={isPlaying}
          paused={pauseLyricsAnimation}
          onSeek={onSeek}
          onOpenFullscreenLyrics={onOpenFullscreenLyrics}
        />
      )}

      {/* ============ MOBILE / iOS FULL-PARITY LAYOUT ============ */}
      <div className="flex flex-col gap-1 px-3 pb-1.5 pt-2 md:hidden">
        {/* Row 1: Artwork + Title + All utility actions */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenNowPlaying}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-0.5 text-left active:bg-ev-hover"
            aria-label="Open full-screen Now Playing"
          >
            <ArtworkTile
              src={track.artworkUrl}
              alt={track.title}
              dominantColor={track.dominantColor}
              iconSize="sm"
              className="h-11 w-11 shrink-0 rounded-xl shadow-md"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-semibold text-ev-text">
                {track.title}
              </div>
              <div className="truncate text-[11.5px] text-ev-muted">
                {track.artist}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            {onOpenPlaybackExtras && (
              <button
                type="button"
                onClick={onOpenPlaybackExtras}
                className={`relative flex h-9 items-center justify-center gap-1 rounded-xl px-2 transition-colors ${
                  hasActiveExtras
                    ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                    : 'text-ev-muted active:bg-ev-hover active:text-ev-text'
                }`}
                aria-label="Playback controls (sleep timer, speed, EQ, crossfade)"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {sleepBadge && (
                  <span className="font-mono-tabular text-[9.5px] font-semibold">
                    {sleepBadge}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenVisualizer}
              aria-label="Open 2D circular wave beat visualizer"
              aria-pressed={visualizerOpen}
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                visualizerOpen
                  ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                  : 'text-ev-muted active:bg-ev-hover active:text-ev-text'
              }`}
            >
              <MiniCircularWaveIcon
                audioRef={audioRef}
                preloadedAnimation={preloadedAnimation}
                isPlaying={isPlaying}
                isActive={visualizerOpen}
              />
            </button>

            {onToggleFloatingMiniPlayer && (
              <button
                type="button"
                onClick={onToggleFloatingMiniPlayer}
                aria-label="Toggle Picture-in-Picture lyrics"
                aria-pressed={floatingMiniPlayerOpen}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                  floatingMiniPlayerOpen
                    ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                    : 'text-ev-muted active:bg-ev-hover active:text-ev-accent'
                }`}
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenFullscreenLyrics?.()}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted transition-colors active:bg-ev-hover active:text-ev-accent"
              aria-label="Open fullscreen lyrics"
            >
              <MicVocal className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onToggleInspector('queue')}
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                inspectorOpen && inspectorMode === 'queue'
                  ? 'bg-ev-accent/15 text-ev-accent'
                  : 'text-ev-muted active:bg-ev-hover active:text-ev-accent'
              }`}
              aria-label="Open queue panel"
            >
              <ListMusic className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Row 2: Visible timestamps + interactive seek scrubber */}
        <MiniPlayerScrubber duration={duration} onSeek={onSeek} compact />

        {/* Row 3: Complete transport parity (Shuffle, Prev, Play/Pause, Next, Repeat) */}
        <div className="flex items-center justify-center gap-3 pb-0.5">
          <button
            type="button"
            onClick={onToggleShuffle}
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              shuffle
                ? 'bg-ev-accent/15 text-ev-accent'
                : 'text-ev-muted active:bg-ev-hover active:text-ev-text'
            }`}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
          >
            <Shuffle className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onPrev}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-text transition-colors active:bg-ev-hover"
            aria-label="Previous track"
          >
            <SkipBack className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-ev-play-bg text-ev-play-ink shadow-md active:scale-95 transition-transform"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <Pause className="h-5 w-5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={onNext}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-text transition-colors active:bg-ev-hover"
            aria-label="Next track"
          >
            <SkipForward className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={onCycleRepeat}
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              repeatMode !== 'off'
                ? 'bg-ev-accent/15 text-ev-accent'
                : 'text-ev-muted active:bg-ev-hover active:text-ev-text'
            }`}
            aria-label={`Repeat mode: ${repeatMode}`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="h-4 w-4" />
            ) : (
              <Repeat className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* ============ DESKTOP / TABLET SINGLE-ROW LAYOUT ============ */}
      <div className="mx-auto hidden h-[72px] items-center justify-between gap-3 px-5 md:flex">
        {/* Left: Track Info & Expand Trigger */}
        <div className="flex min-w-0 flex-1 items-center gap-3 md:max-w-[300px] lg:max-w-[340px]">
          <button
            type="button"
            onClick={onOpenNowPlaying}
            className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left transition-colors hover:bg-ev-hover"
            aria-label="Open full-screen Now Playing"
          >
            <ArtworkTile
              src={track.artworkUrl}
              alt={track.title}
              dominantColor={track.dominantColor}
              iconSize="sm"
              className="h-12 w-12 shrink-0 rounded-xl shadow-md transition-transform duration-300 group-hover:scale-[1.04]"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ev-text">
                {track.title}
              </div>
              <div className="mt-0.5 truncate text-xs text-ev-muted">
                {track.artist}
              </div>
            </div>
            <ChevronUp className="h-4 w-4 shrink-0 text-ev-muted transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:text-ev-text" />
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            {onOpenPlaybackExtras && (
              <button
                type="button"
                onClick={onOpenPlaybackExtras}
                className={`relative flex h-11 shrink-0 items-center justify-center gap-1 rounded-xl px-2.5 transition-colors ${
                  hasActiveExtras
                    ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                    : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                }`}
                aria-label="Playback controls (sleep timer, speed, EQ, crossfade)"
                title="Playback Controls (Sleep Timer, Speed, EQ, Crossfade)"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {sleepBadge && (
                  <span className="font-mono-tabular text-[10px] font-semibold">
                    {sleepBadge}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenVisualizer}
              aria-label="Open 2D circular wave beat visualizer"
              aria-pressed={visualizerOpen}
              title="2D Circular Beat Wave Visualizer"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
                visualizerOpen
                  ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
            >
              <MiniCircularWaveIcon
                audioRef={audioRef}
                preloadedAnimation={preloadedAnimation}
                isPlaying={isPlaying}
                isActive={visualizerOpen}
              />
            </button>
          </div>
        </div>

        {/* Center: Transport & Precision Scrubber */}
        <div className="flex max-w-xl flex-1 flex-col items-center justify-center gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleShuffle}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                shuffle
                  ? 'bg-ev-accent/12 text-ev-accent'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
              aria-label="Toggle shuffle"
              aria-pressed={shuffle}
            >
              <Shuffle className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onPrev}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-text transition-colors hover:bg-ev-hover"
              aria-label="Previous track"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-ev-play-bg text-ev-play-ink shadow-md transition-transform hover:scale-105 active:scale-95"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-text transition-colors hover:bg-ev-hover"
              aria-label="Next track"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                repeatMode !== 'off'
                  ? 'bg-ev-accent/12 text-ev-accent'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
              aria-label={`Repeat mode: ${repeatMode}`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-4 w-4" />
              ) : (
                <Repeat className="h-4 w-4" />
              )}
            </button>
          </div>

          <MiniPlayerScrubber duration={duration} onSeek={onSeek} />
        </div>

        {/* Right: Floating Miniplayer, Lyrics, Queue & Volume */}
        <div className="flex w-[160px] items-center justify-end gap-1.5 lg:w-[300px]">
          {onToggleFloatingMiniPlayer && (
            <button
              type="button"
              onClick={onToggleFloatingMiniPlayer}
              className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                floatingMiniPlayerOpen
                  ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
              aria-label="Toggle Picture-in-Picture lyrics (stays on top of every app)"
              aria-pressed={floatingMiniPlayerOpen}
              title="Picture-in-Picture (Always on Top)"
            >
              <PictureInPicture2 className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenFullscreenLyrics?.()}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            aria-label="Open fullscreen lyrics"
            title="Fullscreen Lyrics (L)"
          >
            <MicVocal className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onToggleInspector('queue')}
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
              inspectorOpen && inspectorMode === 'queue'
                ? 'bg-ev-accent/15 text-ev-accent'
                : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
            }`}
            aria-label="Toggle queue panel"
            title="Queue"
          >
            <ListMusic className="h-4 w-4" />
          </button>

          <div className="ml-1 hidden items-center gap-1.5 lg:flex">
            <button
              type="button"
              onClick={onToggleMute}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              aria-label={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
              aria-label="Volume"
              className="ev-slider h-4 w-24"
              style={{
                backgroundImage: `linear-gradient(to right, var(--ev-play-bg) 0%, var(--ev-play-bg) ${
                  (isMuted ? 0 : volume) * 100
                }%, var(--ev-slider-track) ${(isMuted ? 0 : volume) * 100}%, var(--ev-slider-track) 100%)`,
                backgroundSize: '100% 4px',
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
              }}
            />
          </div>
        </div>
      </div>
    </footer>
  );
});
