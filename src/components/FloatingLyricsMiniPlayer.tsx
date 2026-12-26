import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  AnimatedWordTrack,
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  getStoredShowRomanization,
  resolveActiveLyricState,
  setStoredShowRomanization,
  useLiveLyricTime,
} from './AnimatedLyricText';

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
const CARD_HEIGHT_ESTIMATE = 336;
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
  const liveBaseTime = useLiveLyricTime(audioRef, isPlaying, lyric.syncMode, trackId);
  const effectiveTime = liveBaseTime + DEFAULT_LYRIC_LEAD_SEC - lyric.offsetMs / 1000;

  const {
    activeLineIndex,
    activeLine,
    prevLine,
    nextLine,
    isInterlude,
    interludeProgress,
    lineProgress,
    isMainTrackActive,
    isBgTrackActive,
  } = useMemo(() => resolveActiveLyricState(lyric, effectiveTime), [lyric, effectiveTime]);

  const seekWordTo = useCallback(
    (startTime: number) => {
      onSeek(Math.max(0, startTime + lyric.offsetMs / 1000));
    },
    [onSeek, lyric.offsetMs]
  );

  const prevIdxRef = useRef<number>(activeLineIndex);
  const directionRef = useRef<number>(1);
  if (activeLineIndex !== prevIdxRef.current) {
    if (activeLineIndex >= 0 && prevIdxRef.current >= 0) {
      directionRef.current = activeLineIndex > prevIdxRef.current ? 1 : -1;
    }
    prevIdxRef.current = activeLineIndex;
  }
  const slideDir = directionRef.current;

  const mainWords = activeLine?.words && activeLine.words.length > 0 ? activeLine.words : null;
  const bgWords =
    activeLine?.backgroundWords && activeLine.backgroundWords.length > 0
      ? activeLine.backgroundWords
      : null;
  const romWords = activeLine ? romanizedWordsMap[activeLine.id] : undefined;
  const bgRomWords = activeLine ? bgRomanizedWordsMap[activeLine.id] : undefined;

  return (
    <div className="ev-lyrics-mask relative flex min-h-[168px] flex-col justify-center overflow-hidden px-4 py-3 text-center">
      <AnimatePresence mode="wait" initial={false} custom={slideDir}>
        {isInterlude ? (
          <motion.div
            key="interlude"
            custom={slideDir}
            initial={{ opacity: 0, y: slideDir * 24, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: slideDir * -24, scale: 0.94 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center gap-2.5 py-2"
          >
            {prevLine && (
              <div className="w-full truncate text-xs font-medium text-white/32">
                {prevLine.text}
              </div>
            )}
            <div className="flex items-center gap-2.5 py-1" aria-label="Instrumental interlude">
              {[0, 1, 2].map((dot) => (
                <span
                  key={dot}
                  className="ev-interlude-dot h-2.5 w-2.5 rounded-full bg-white"
                  style={{ animationDelay: `${dot * 0.2}s` }}
                />
              ))}
            </div>
            <div className="h-[2px] w-24 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full origin-left rounded-full bg-white/75"
                style={{ transform: `scaleX(${Math.max(0.05, interludeProgress)})` }}
              />
            </div>
            {nextLine && (
              <div className="w-full truncate text-xs font-medium text-white/40">
                {nextLine.text}
              </div>
            )}
          </motion.div>
        ) : activeLine ? (
          <motion.div
            key={`${trackId}_${activeLine.id}_${activeLineIndex}`}
            custom={slideDir}
            initial={{ opacity: 0, y: slideDir * 28, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: slideDir * -28, scale: 0.95 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="flex w-full flex-col items-center gap-1.5"
          >
            {/* Previous line gliding upward */}
            <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/36">
              {prevLine ? prevLine.text : ''}
            </div>

            <div className="flex w-full flex-col items-center py-0.5">
              {/* 1. Main Vocal */}
              <div
                className={`font-display leading-[1.24] tracking-[-0.015em] ${
                  activeLine.isBackgroundOnly
                    ? 'text-[17px] font-semibold text-white/75'
                    : 'text-[21px] font-bold text-white'
                }`}
              >
                {mainWords ? (
                  <AnimatedWordTrack
                    keyPrefix={`fl_${activeLine.id}_m`}
                    words={mainWords}
                    effectiveTime={effectiveTime}
                    trackActive={isMainTrackActive}
                    isPrimaryMain={!activeLine.isBackgroundOnly}
                    dimClass={activeLine.isBackgroundOnly ? 'text-white/50' : 'text-white/45'}
                    onWordClick={lyric.syncMode !== 'plain' ? seekWordTo : undefined}
                  />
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
                    {activeLine.text}
                  </span>
                ) : (
                  <span>{activeLine.text}</span>
                )}
              </div>

              {/* Animated Romanization */}
              {showRomanization && romWords && romWords.length > 0 && (
                <div className="mt-1 text-[12.5px] font-medium leading-snug tracking-[0.01em] text-white/65">
                  {lyric.syncMode !== 'plain' ? (
                    <AnimatedWordTrack
                      keyPrefix={`fl_${activeLine.id}_mr`}
                      words={romWords}
                      effectiveTime={effectiveTime}
                      trackActive={isMainTrackActive}
                      isPrimaryMain={false}
                      dimClass="text-white/42"
                      onWordClick={seekWordTo}
                    />
                  ) : (
                    <span>{activeLine.romanized}</span>
                  )}
                </div>
              )}

              {/* 2. Background Vocal (independently animated) */}
              {(bgWords || activeLine.backgroundText) && (
                <div className="font-display mt-1.5 text-[14px] font-medium leading-snug text-white/70">
                  {bgWords ? (
                    <AnimatedWordTrack
                      keyPrefix={`fl_${activeLine.id}_bg`}
                      words={bgWords}
                      effectiveTime={effectiveTime}
                      trackActive={isBgTrackActive}
                      isPrimaryMain={false}
                      dimClass="text-white/42"
                      onWordClick={lyric.syncMode !== 'plain' ? seekWordTo : undefined}
                    />
                  ) : (
                    <span className="text-white/55">{activeLine.backgroundText}</span>
                  )}
                </div>
              )}

              {/* Background Romanization */}
              {showRomanization && bgRomWords && bgRomWords.length > 0 && (
                <div className="mt-0.5 text-[11px] leading-snug text-white/50">
                  {lyric.syncMode !== 'plain' ? (
                    <AnimatedWordTrack
                      keyPrefix={`fl_${activeLine.id}_bgr`}
                      words={bgRomWords}
                      effectiveTime={effectiveTime}
                      trackActive={isBgTrackActive}
                      isPrimaryMain={false}
                      dimClass="text-white/36"
                      onWordClick={seekWordTo}
                    />
                  ) : (
                    <span>{activeLine.backgroundRomanized}</span>
                  )}
                </div>
              )}
            </div>

            {/* Next line gliding up from below */}
            <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/45">
              {nextLine ? nextLine.text : ''}
            </div>

            {/* Active line progress hairline */}
            {lyric.syncMode !== 'plain' && (
              <div className="mx-auto mt-0.5 h-[2px] w-28 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full origin-left rounded-full bg-white/80"
                  style={{ transform: `scaleX(${Math.max(0.03, lineProgress)})` }}
                />
              </div>
            )}
          </motion.div>
        ) : (
          <motion.p
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="text-sm text-white/50"
          >
            Waiting for vocals…
          </motion.p>
        )}
      </AnimatePresence>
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
          className="ev-cinema-surface fixed z-40 overflow-hidden rounded-[22px] border border-white/15 bg-[#0B0C10]/90 text-white shadow-[0_24px_64px_rgba(0,0,0,0.62)] backdrop-blur-2xl select-none"
        >
          {/* Full-bleed blurred song artwork background */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {track.artworkUrl ? (
              <img
                src={track.artworkUrl}
                alt=""
                className="h-full w-full scale-125 object-cover opacity-55 blur-2xl saturate-150"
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
