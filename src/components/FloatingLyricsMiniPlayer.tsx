import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  GripHorizontal,
  Languages,
  Maximize2,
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
import { ArtworkTile } from './ArtworkTile';
import {
  buildLineRomanizationMaps,
  getStoredShowRomanization,
  setStoredShowRomanization,
} from './AnimatedLyricText';
import { SyncedLyricsList } from './lyrics/SyncedLyricsList';

interface FloatingLyricsMiniPlayerProps {
  isOpen: boolean;
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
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

const CARD_WIDTH_DESKTOP = 360;
const CARD_HEIGHT_ESTIMATE = 380;
const VIEWPORT_PAD = 12;

function clampPosition(x: number, y: number, cardW: number, cardH: number) {
  const maxX = Math.max(VIEWPORT_PAD, window.innerWidth - cardW - VIEWPORT_PAD);
  const maxY = Math.max(VIEWPORT_PAD, window.innerHeight - cardH - 120);
  return {
    x: Math.min(Math.max(VIEWPORT_PAD, x), maxX),
    y: Math.min(Math.max(VIEWPORT_PAD, y), maxY),
  };
}

interface FloatingLyricsStageProps {
  trackId: string;
  lyric: LyricRecord;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  showRomanization: boolean;
  romanizedWordsMap: ReturnType<typeof buildLineRomanizationMaps>['romanizedWordsMap'];
  bgRomanizedWordsMap: ReturnType<typeof buildLineRomanizationMaps>['bgRomanizedWordsMap'];
  onSeek: (time: number) => void;
}

const FloatingLyricsStage: React.FC<FloatingLyricsStageProps> = React.memo(({
  trackId,
  lyric,
  audioRef,
  isPlaying,
  showRomanization,
  romanizedWordsMap,
  bgRomanizedWordsMap,
  onSeek,
}) => {
  return (
    <div className="flex h-[212px] min-h-0 flex-col overflow-hidden px-1">
      <SyncedLyricsList
        trackId={trackId}
        lyric={lyric}
        audioRef={audioRef}
        isPlaying={isPlaying}
        showRomanization={showRomanization}
        romanizedWordsMap={romanizedWordsMap}
        bgRomanizedWordsMap={bgRomanizedWordsMap}
        onSeek={onSeek}
        compact={true}
        cinemaMode={true}
        fullscreenMode={false}
        textPrimary="text-white"
        textMuted="text-white/65"
      />
    </div>
  );
});

export const FloatingLyricsMiniPlayer: React.FC<FloatingLyricsMiniPlayerProps> = React.memo(({
  isOpen,
  track,
  lyric,
  audioRef,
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
  const currentTime = usePlaybackTime();
  const cardRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 80 };
    const w = Math.min(CARD_WIDTH_DESKTOP, window.innerWidth - 24);
    return clampPosition(
      window.innerWidth - w - 20,
      Math.max(76, window.innerHeight - CARD_HEIGHT_ESTIMATE - 148),
      w,
      CARD_HEIGHT_ESTIMATE
    );
  });

  const [showRomanization, setShowRomanization] = useState<boolean>(() =>
    getStoredShowRomanization()
  );

  useEffect(() => {
    const onResize = () => {
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width ?? Math.min(CARD_WIDTH_DESKTOP, window.innerWidth - 24);
      const h = rect?.height ?? CARD_HEIGHT_ESTIMATE;
      setPosition((prev) => clampPosition(prev.x, prev.y, w, h));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );

  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );

  const toggleRomanization = () => {
    setShowRomanization((prev) => {
      const next = !prev;
      setStoredShowRomanization(next);
      return next;
    });
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: position.x,
      originY: position.y,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width ?? Math.min(CARD_WIDTH_DESKTOP, window.innerWidth - 24);
    const h = rect?.height ?? CARD_HEIGHT_ESTIMATE;
    setPosition(
      clampPosition(
        drag.originX + (e.clientX - drag.startX),
        drag.originY + (e.clientY - drag.startY),
        w,
        h
      )
    );
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragStateRef.current = null;
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <AnimatePresence>
      {isOpen && track && (
        <motion.aside
          ref={cardRef}
          aria-label="Floating animated lyrics miniplayer"
          initial={{ opacity: 0, scale: 0.92, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.92, y: 18 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          style={{
            left: `${position.x}px`,
            top: `${position.y}px`,
            width: 'min(360px, calc(100vw - 24px))',
          }}
          className="ev-cinema-surface fixed z-40 overflow-hidden rounded-[22px] border border-white/15 bg-[#0B0C10]/94 text-white shadow-[0_24px_64px_rgba(0,0,0,0.62)] select-none"
        >
          {/* Full-bleed blurred song artwork background */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {track.artworkUrl ? (
              <img
                src={track.artworkUrl}
                alt=""
                className="h-full w-full scale-110 object-cover opacity-45 blur-xl saturate-125"
              />
            ) : (
              <div
                className="h-full w-full opacity-55"
                style={{
                  background: `radial-gradient(circle at 25% 20%, ${track.dominantColor || '#4B3A2A'}, #0B0C10 78%)`,
                }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/48 to-black/78" />
          </div>

          {/* Drag handle header */}
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            className="relative z-10 flex cursor-grab items-center justify-between gap-2 border-b border-white/10 px-3 py-2.5 touch-none active:cursor-grabbing"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <ArtworkTile
                src={track.artworkUrl}
                alt={track.title}
                dominantColor={track.dominantColor}
                iconSize="sm"
                className="h-10 w-10 shrink-0 rounded-xl shadow-md"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold text-white">
                  {track.title}
                </div>
                <div className="flex items-center gap-1.5 truncate text-[11px] text-white/65">
                  <span className="truncate">{track.artist}</span>
                  <GripHorizontal className="h-3 w-3 shrink-0 text-white/35" />
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {hasOtherLanguageLyrics && (
                <button
                  type="button"
                  onClick={toggleRomanization}
                  aria-label="Toggle romanized lyrics"
                  aria-pressed={showRomanization}
                  title={showRomanization ? 'Hide romanization' : 'Show romanization'}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                    showRomanization
                      ? 'bg-white/20 text-white'
                      : 'text-white/65 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Languages className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={onExpandFullscreen}
                aria-label="Open full-screen lyrics"
                title="Expand Fullscreen Lyrics"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Maximize2 className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close floating miniplayer"
                title="Close"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Animated Lyrics Stage */}
          <div className="relative z-10">
            {structuredLyric && structuredLyric.lines.length > 0 ? (
              <FloatingLyricsStage
                trackId={track.id}
                lyric={structuredLyric}
                audioRef={audioRef}
                isPlaying={isPlaying}
                showRomanization={showRomanization}
                romanizedWordsMap={romanizedWordsMap}
                bgRomanizedWordsMap={bgRomanizedWordsMap}
                onSeek={onSeek}
              />
            ) : (
              <div className="flex min-h-[120px] flex-col items-center justify-center px-4 py-5 text-center">
                <p className="text-sm font-medium text-white/75">No lyrics</p>
                <button
                  type="button"
                  onClick={onExpandFullscreen}
                  className="mt-2.5 min-h-[38px] rounded-xl bg-white/14 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-white/22"
                >
                  Open Lyrics
                </button>
              </div>
            )}
          </div>

          {/* Progress Scrubber + Compact Transport */}
          <div className="relative z-10 border-t border-white/10 bg-black/22 px-3.5 pb-3 pt-2">
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular w-9 text-[10.5px] text-white/60">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.1}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => onSeek(parseFloat(e.target.value))}
                aria-label="Seek position"
                className="ev-slider h-5 flex-1"
                style={{
                  backgroundImage: `linear-gradient(to right, #FFFFFF 0%, #FFFFFF ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%, rgba(255,255,255,0.22) 100%)`,
                  backgroundSize: '100% 4px',
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: 'center',
                }}
              />
              <span className="font-mono-tabular w-9 text-right text-[10.5px] text-white/60">
                {formatTime(duration)}
              </span>
            </div>

            <div className="mt-1 flex items-center justify-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.88 }}
                onClick={onToggleShuffle}
                aria-label="Toggle shuffle"
                aria-pressed={shuffle}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                  shuffle
                    ? 'bg-ev-accent/20 text-ev-accent'
                    : 'text-white/65 hover:bg-white/12 hover:text-white'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" />
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.86 }}
                onClick={onPrev}
                aria-label="Previous track"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#0B0C10] shadow-lg transition-opacity hover:opacity-95"
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                )}
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.86 }}
                onClick={onNext}
                aria-label="Next track"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.88 }}
                onClick={onCycleRepeat}
                aria-label={`Repeat mode: ${repeatMode}`}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                  repeatMode !== 'off'
                    ? 'bg-ev-accent/20 text-ev-accent'
                    : 'text-white/65 hover:bg-white/12 hover:text-white'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="h-3.5 w-3.5" />
                ) : (
                  <Repeat className="h-3.5 w-3.5" />
                )}
              </motion.button>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
});
