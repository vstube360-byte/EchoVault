import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Expand,
  Languages,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { LyricRecord, RepeatMode, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { ensureStructuredLyricRecord } from '../utils/lyricsParser';
import { DynamicArtworkPalette } from '../utils/themes';
import { ArtworkTile } from './ArtworkTile';
import { BlurredArtworkBackdrop } from './BlurredArtworkBackdrop';
import {
  buildLineRomanizationMaps,
  getStoredShowRomanization,
  setStoredShowRomanization,
} from './AnimatedLyricText';
import { SyncedLyricsList } from './lyrics/SyncedLyricsList';

export interface IpadMiniPlayerProps {
  isOpen: boolean;
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  palette?: DynamicArtworkPalette | null;
  isPlaying: boolean;
  duration: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onClose: () => void;
  onExpandFullscreen: () => void;
}

const COMPACT_WIDTH = 420;
const EXPANDED_WIDTH = 540;
const COMPACT_LYRICS_HEIGHT = 290;
const EXPANDED_LYRICS_HEIGHT = 400;
const VIEWPORT_MARGIN = 16;

function clampCoords(x: number, y: number, width: number, height: number) {
  const isStandalone =
    typeof window !== 'undefined' &&
    (Boolean((window.navigator as { standalone?: boolean }).standalone) ||
      window.matchMedia?.('(display-mode: standalone)').matches);
  const minY = isStandalone ? 48 : VIEWPORT_MARGIN;
  const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
  const maxY = Math.max(minY, window.innerHeight - height - 24);
  return {
    x: Math.min(Math.max(VIEWPORT_MARGIN, x), maxX),
    y: Math.min(Math.max(minY, y), maxY),
  };
}

const MiniPlayerScrubber: React.FC<{
  duration: number;
  onSeek: (time: number) => void;
}> = React.memo(({ duration, onSeek }) => {
  const currentTime = usePlaybackTime();
  const safeDur = Math.max(1, duration);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="flex items-center gap-2.5">
      <span className="font-mono-tabular w-9 text-[11px] text-white/60">
        {formatTime(currentTime)}
      </span>
      <input
        type="range"
        min={0}
        max={safeDur}
        step={0.1}
        value={Math.min(currentTime, safeDur)}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        aria-label="Seek position"
        className="ev-slider h-6 flex-1 cursor-pointer"
        style={{
          backgroundImage: `linear-gradient(to right, rgba(255,255,255,0.96) 0%, rgba(255,255,255,0.96) ${progressPct}%, rgba(255,255,255,0.2) ${progressPct}%, rgba(255,255,255,0.2) 100%)`,
          backgroundSize: '100% 3px',
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center',
        }}
      />
      <span className="font-mono-tabular w-9 text-right text-[11px] text-white/60">
        -{formatTime(Math.max(0, duration - currentTime))}
      </span>
    </div>
  );
});

/**
 * Completely redesigned iPadOS-first floating miniplayer.
 * Shares the exact same BlurredArtworkBackdrop and SyncedLyricsList engine
 * (Lyrics.Animate + RefreshedSweep + RefreshedLift + Spring scrolling) as the
 * main lyrics view with zero duplicated animation code.
 */
export const IpadMiniPlayer: React.FC<IpadMiniPlayerProps> = React.memo(({
  isOpen,
  track,
  lyric,
  audioRef,
  palette = null,
  isPlaying,
  duration,
  shuffle,
  repeatMode,
  onSeek,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
  onClose,
  onExpandFullscreen,
}) => {
  const cardRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [showRomanization, setShowRomanization] = useState<boolean>(() =>
    getStoredShowRomanization()
  );

  const targetWidth = expanded ? EXPANDED_WIDTH : COMPACT_WIDTH;
  const lyricsHeight = expanded ? EXPANDED_LYRICS_HEIGHT : COMPACT_LYRICS_HEIGHT;
  const estimatedHeight = lyricsHeight + 178;

  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 80 };
    const w = Math.min(COMPACT_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
    const h = COMPACT_LYRICS_HEIGHT + 178;
    return clampCoords(
      window.innerWidth - w - 20,
      Math.max(64, window.innerHeight - h - 108),
      w,
      h
    );
  });

  // Re-clamp cleanly whenever the viewport resizes or the user toggles Compact/Large
  useEffect(() => {
    const syncClamp = () => {
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width ?? Math.min(targetWidth, window.innerWidth - VIEWPORT_MARGIN * 2);
      const h = rect?.height ?? estimatedHeight;
      setPos((prev) => clampCoords(prev.x, prev.y, w, h));
    };
    const raf = window.requestAnimationFrame(syncClamp);
    window.addEventListener('resize', syncClamp);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncClamp);
    };
  }, [targetWidth, estimatedHeight, isOpen]);

  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );

  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );

  const handleToggleRom = useCallback(() => {
    setShowRomanization((prev) => {
      const next = !prev;
      setStoredShowRomanization(next);
      return next;
    });
  }, []);

  const handleDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button, input')) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pos.x,
        originY: pos.y,
      };
    },
    [pos.x, pos.y]
  );

  const handleDragMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width ?? Math.min(targetWidth, window.innerWidth - VIEWPORT_MARGIN * 2);
      const h = rect?.height ?? estimatedHeight;
      setPos(
        clampCoords(
          drag.originX + (e.clientX - drag.startX),
          drag.originY + (e.clientY - drag.startY),
          w,
          h
        )
      );
    },
    [targetWidth, estimatedHeight]
  );

  const handleDragEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  }, []);

  return (
    <AnimatePresence>
      {isOpen && track && (
        <motion.aside
          ref={cardRef}
          aria-label="iPad miniplayer"
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          style={{
            width: `min(${targetWidth}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`,
            transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
            left: 0,
            top: 0,
          }}
          className="ev-cinema-surface fixed z-40 overflow-hidden rounded-[26px] bg-[#08090D] text-white shadow-[0_28px_80px_rgba(0,0,0,0.68)] ring-1 ring-white/12 select-none will-change-transform"
        >
          {/* Same blurred artwork theme backdrop as main fullscreen lyrics */}
          <BlurredArtworkBackdrop
            artworkUrl={track.artworkUrl}
            dominantColor={track.dominantColor}
            palette={palette}
            isPlaying={isPlaying}
            intensity="stage"
          />

          {/* Top Drag Handle & Track Bar */}
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            className="relative z-10 cursor-grab touch-none px-4 pb-2 pt-2.5 active:cursor-grabbing"
          >
            <div className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-white/24" aria-hidden="true" />

            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <ArtworkTile
                  src={track.artworkUrl}
                  alt={track.title}
                  dominantColor={track.dominantColor}
                  iconSize="sm"
                  className="h-11 w-11 shrink-0 rounded-xl shadow-md"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-display truncate text-[14px] font-semibold tracking-tight text-white">
                    {track.title}
                  </div>
                  <div className="truncate text-[12px] text-white/65">
                    {track.artist}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center">
                {hasOtherLanguageLyrics && (
                  <button
                    type="button"
                    onClick={handleToggleRom}
                    aria-label="Toggle romanized lyrics"
                    aria-pressed={showRomanization}
                    title={showRomanization ? 'Hide romanization' : 'Show romanization'}
                    className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                      showRomanization
                        ? 'text-white'
                        : 'text-white/55 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Languages className="h-[18px] w-[18px]" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  aria-label={expanded ? 'Switch to compact size' : 'Switch to larger size'}
                  title={expanded ? 'Compact size' : 'Larger size'}
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {expanded ? (
                    <Minimize2 className="h-[18px] w-[18px]" />
                  ) : (
                    <Expand className="h-[18px] w-[18px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onExpandFullscreen}
                  aria-label="Open full-screen lyrics"
                  title="Fullscreen lyrics"
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Maximize2 className="h-[17px] w-[17px]" />
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close miniplayer"
                  title="Close"
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-[18px] w-[18px]" />
                </button>
              </div>
            </div>
          </div>

          {/* Central Lyrics Stage — 100% shared SyncedLyricsList engine */}
          <div
            className="relative z-10 flex min-h-0 flex-col overflow-hidden px-3"
            style={{ height: `${lyricsHeight}px` }}
          >
            {structuredLyric && structuredLyric.lines.length > 0 ? (
              <SyncedLyricsList
                trackId={track.id}
                lyric={structuredLyric}
                audioRef={audioRef}
                isPlaying={isPlaying}
                showRomanization={showRomanization}
                romanizedWordsMap={romanizedWordsMap}
                bgRomanizedWordsMap={bgRomanizedWordsMap}
                onSeek={onSeek}
                compact={!expanded}
                cinemaMode={true}
                fullscreenMode={false}
                textPrimary="text-white"
                textMuted="text-white/60"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
                <ArtworkTile
                  src={track.artworkUrl}
                  alt={track.title}
                  dominantColor={track.dominantColor}
                  iconSize="lg"
                  className="h-32 w-32 rounded-2xl shadow-2xl"
                />
                <div className="space-y-1">
                  <p className="font-display text-sm font-semibold text-white">No lyrics yet</p>
                  <p className="text-xs text-white/60">{track.title} · {track.artist}</p>
                </div>
                <button
                  type="button"
                  onClick={onExpandFullscreen}
                  className="min-h-[44px] cursor-pointer rounded-xl bg-white/14 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/22 whitespace-nowrap"
                >
                  Open Lyrics
                </button>
              </div>
            )}
          </div>

          {/* Bottom Scrubber & Thumb-Zone Transport Controls */}
          <div className="relative z-10 px-4 pb-4 pt-2">
            <MiniPlayerScrubber duration={duration} onSeek={onSeek} />

            <div className="mt-1.5 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label="Toggle shuffle"
                aria-pressed={shuffle}
                className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl transition-transform active:scale-90 ${
                  shuffle ? 'text-white' : 'text-white/50 hover:text-white/85'
                }`}
              >
                <Shuffle className="h-[18px] w-[18px]" />
              </button>

              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous track"
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-white/85 transition-transform hover:text-white active:scale-90"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-12 w-12 cursor-pointer items-center justify-center rounded-full bg-white text-[#08090D] shadow-lg transition-transform active:scale-92"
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
                aria-label="Next track"
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-white/85 transition-transform hover:text-white active:scale-90"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={`Repeat mode: ${repeatMode}`}
                className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl transition-transform active:scale-90 ${
                  repeatMode !== 'off' ? 'text-white' : 'text-white/50 hover:text-white/85'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="h-[18px] w-[18px]" />
                ) : (
                  <Repeat className="h-[18px] w-[18px]" />
                )}
              </button>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
});
