import React, { useRef } from 'react';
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
import { BeatAnimationTrack, LyricRecord, RepeatMode, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { ensureStructuredLyricRecord } from '../utils/lyricsParser';
import { ArtworkTile } from './ArtworkTile';
import { MiniCircularWaveIcon } from './CircularWaveVisualizer';
import {
  AnimatedWordTrack,
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  getStoredShowRomanization,
  resolveActiveLyricState,
  subscribeShowRomanization,
  useLiveLyricTime,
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
 * Isolated slim live-lyrics strip inside the bottom MiniPlayer dock.
 * Subscribes to high-frequency playback time independently and pauses when covered.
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
  const structuredLyric = React.useMemo(() => ensureStructuredLyricRecord(lyric), [lyric]);
  const { romanizedWordsMap, bgRomanizedWordsMap } = React.useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );
  const [showRomanization, setShowRomanization] = React.useState<boolean>(() =>
    getStoredShowRomanization()
  );
  React.useEffect(() => subscribeShowRomanization(setShowRomanization), []);
  const liveBaseTime = useLiveLyricTime(
    audioRef,
    isPlaying,
    structuredLyric.syncMode,
    trackId,
    paused
  );
  const effectiveTime = liveBaseTime + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000;

  const {
    activeLineIndex,
    activeLine,
    isInterlude,
    lineProgress,
    isMainTrackActive,
    isBgTrackActive,
  } = React.useMemo(
    () => resolveActiveLyricState(structuredLyric, effectiveTime),
    [structuredLyric, effectiveTime]
  );

  const seekWordTo = React.useCallback(
    (startTime: number) => {
      onSeek(Math.max(0, startTime + structuredLyric.offsetMs / 1000));
    },
    [onSeek, structuredLyric.offsetMs]
  );

  const prevIdxRef = React.useRef<number>(activeLineIndex);
  const directionRef = React.useRef<number>(1);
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

  const hasAnyRomanization =
    showRomanization && Boolean(romWords?.length || bgRomWords?.length);

  const isWordMode = structuredLyric.syncMode === 'word';
  const isPlain = structuredLyric.syncMode === 'plain';

  return (
    <div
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
      className={`group relative flex w-full cursor-pointer items-center justify-center overflow-hidden border-b border-ev-border/70 bg-ev-bg/45 px-4 text-center transition-colors hover:bg-ev-hover/60 ${
        hasAnyRomanization ? 'h-[54px]' : 'h-[42px]'
      }`}
    >
      <div className="relative h-full w-full overflow-hidden">
        <AnimatePresence initial={false} custom={slideDir}>
          {isInterlude ? (
            <motion.div
              key="mini-interlude"
              custom={slideDir}
              initial={{ opacity: 0, y: slideDir * 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: slideDir * -28 }}
              transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 flex items-center justify-center gap-2 py-1"
              aria-label="Instrumental interlude"
            >
              {[0, 1, 2].map((dot) => (
                <span
                  key={dot}
                  className="ev-interlude-dot h-2 w-2 rounded-full bg-ev-accent"
                  style={{ animationDelay: `${dot * 0.2}s` }}
                />
              ))}
            </motion.div>
          ) : activeLine ? (
            <motion.div
              key={`${trackId}_strip_${activeLine.id}_${activeLineIndex}`}
              custom={slideDir}
              initial={{ opacity: 0, y: slideDir * 32 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: slideDir * -32 }}
              transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 flex max-w-full flex-col items-center justify-center leading-tight"
            >
              <div className="flex max-w-full items-baseline justify-center gap-x-2.5 overflow-hidden px-1 py-1 text-ellipsis whitespace-nowrap">
                {/* Main vocal line */}
                <span
                  className={`font-display text-[13.5px] leading-[1.35] tracking-[-0.01em] sm:text-[14.5px] ${
                    activeLine.isBackgroundOnly
                      ? 'font-medium text-ev-muted'
                      : 'font-bold text-ev-text'
                  }`}
                  style={
                    !isWordMode && !isPlain && isMainTrackActive
                      ? { color: 'var(--ev-word-lit)' }
                      : undefined
                  }
                >
                  {isWordMode && mainWords ? (
                    <AnimatedWordTrack
                      keyPrefix={`ms_${activeLine.id}_m`}
                      words={mainWords}
                      effectiveTime={effectiveTime}
                      trackActive={isMainTrackActive}
                      isPrimaryMain={!activeLine.isBackgroundOnly}
                      dimClass="text-ev-muted"
                      compact
                      onWordClick={seekWordTo}
                    />
                  ) : (
                    <span>{activeLine.text}</span>
                  )}
                </span>

                {/* Inline background vocal (desktop & wide iPad) */}
                {(bgWords || activeLine.backgroundText) && (
                  <span
                    className="font-display hidden text-[11.5px] font-medium text-ev-muted sm:inline"
                    style={
                      !isWordMode && !isPlain && isBgTrackActive
                        ? { color: 'var(--ev-word-past)' }
                        : undefined
                    }
                  >
                    {isWordMode && bgWords ? (
                      <AnimatedWordTrack
                        keyPrefix={`ms_${activeLine.id}_bg`}
                        words={bgWords}
                        effectiveTime={effectiveTime}
                        trackActive={isBgTrackActive}
                        isPrimaryMain={false}
                        dimClass="text-ev-muted"
                        compact
                        onWordClick={seekWordTo}
                      />
                    ) : (
                      <span>{activeLine.backgroundText}</span>
                    )}
                  </span>
                )}
              </div>

              {/* Compact romanization line underneath */}
              {showRomanization && (romWords?.length || bgRomWords?.length) ? (
                <div
                  className="flex max-w-full items-baseline justify-center gap-x-2 overflow-hidden px-1 pb-0.5 whitespace-nowrap text-[10.5px] font-medium text-ev-muted"
                  style={
                    !isWordMode && !isPlain && isMainTrackActive
                      ? { color: 'var(--ev-word-past)' }
                      : undefined
                  }
                >
                  {romWords && romWords.length > 0 && (
                    isWordMode ? (
                      <AnimatedWordTrack
                        keyPrefix={`ms_${activeLine.id}_mr`}
                        words={romWords}
                        effectiveTime={effectiveTime}
                        trackActive={isMainTrackActive}
                        isPrimaryMain={false}
                        dimClass="text-ev-muted"
                        compact
                        onWordClick={seekWordTo}
                      />
                    ) : (
                      <span>
                        {activeLine.romanized || romWords.map((w) => (w.joinWithNext ? w.text : `${w.text} `)).join('').trim()}
                      </span>
                    )
                  )}
                  {bgRomWords && bgRomWords.length > 0 && (
                    <span className="hidden sm:inline">
                      {isWordMode ? (
                        <AnimatedWordTrack
                          keyPrefix={`ms_${activeLine.id}_bgr`}
                          words={bgRomWords}
                          effectiveTime={effectiveTime}
                          trackActive={isBgTrackActive}
                          isPrimaryMain={false}
                          dimClass="text-ev-muted"
                          compact
                          onWordClick={seekWordTo}
                        />
                      ) : (
                        <span>
                          {activeLine.backgroundRomanized || bgRomWords.map((w) => (w.joinWithNext ? w.text : `${w.text} `)).join('').trim()}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              ) : null}
            </motion.div>
          ) : (
            <motion.span
              key="mini-waiting"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.7 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center text-[11.5px] text-ev-muted"
            >
              Lyrics
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {/* Subtle live line progress hairline along the bottom edge */}
      {activeLine && !isInterlude && structuredLyric.syncMode !== 'plain' && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] origin-left bg-ev-accent/70"
          style={{ transform: `scaleX(${Math.max(0.02, lineProgress)})` }}
        />
      )}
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
  const currentTime = usePlaybackTime();
  const touchStartY = useRef<number | null>(null);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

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
      {/* Top Edge Interactive Progress Scrubber (tap/drag directly on portrait & compact screens) */}
      <div className="relative h-1.5 w-full overflow-hidden bg-ev-hover md:h-[2.5px]">
        <div
          className="pointer-events-none h-full w-full origin-left bg-ev-accent"
          style={{ transform: `scaleX(${Math.min(1, Math.max(0, progressPct / 100))})` }}
        />
        <input
          type="range"
          min={0}
          max={Math.max(1, duration)}
          step={0.1}
          value={Math.min(currentTime, duration || 1)}
          onChange={(e) => onSeek(parseFloat(e.target.value))}
          aria-label="Scrub track position"
          className="ev-slider absolute -top-3 left-0 h-8 w-full cursor-pointer opacity-0 md:hidden"
        />
      </div>

      {/* Slim Synchronized Animated Lyrics Strip */}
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

      <div className="mx-auto flex h-[72px] items-center justify-between gap-3 px-3 sm:px-5">
        {/* Left: Track Info & Expand Trigger */}
        <div className="flex min-w-0 flex-1 items-center gap-3 md:max-w-[300px] lg:max-w-[340px]">
          <button
            type="button"
            onClick={onOpenNowPlaying}
            className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left transition-colors hover:bg-ev-hover"
            aria-label="Open full-screen Now Playing"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={track.id}
                initial={{ opacity: 0, y: 6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="flex min-w-0 flex-1 items-center gap-3"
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
              </motion.div>
            </AnimatePresence>
            <ChevronUp className="hidden h-4 w-4 shrink-0 text-ev-muted transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:text-ev-text sm:block" />
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            {onOpenPlaybackExtras && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.86 }}
                onClick={onOpenPlaybackExtras}
                className={`relative flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl px-2.5 transition-colors sm:h-11 ${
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
              </motion.button>
            )}

            <motion.button
              type="button"
              whileTap={{ scale: 0.86 }}
              onClick={onOpenVisualizer}
              aria-label="Open 2D circular wave beat visualizer"
              aria-pressed={visualizerOpen}
              title="2D Circular Beat Wave Visualizer"
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors sm:h-11 sm:w-11 ${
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
            </motion.button>
          </div>
        </div>

        {/* Center: Transport & Precision Scrubber */}
        <div className="flex flex-col items-center justify-center gap-1 md:flex-1 md:max-w-xl">
          <div className="flex items-center gap-1 sm:gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              onClick={onToggleShuffle}
              className={`hidden h-10 w-10 items-center justify-center rounded-xl transition-colors sm:flex ${
                shuffle
                  ? 'text-ev-accent bg-ev-accent/12'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
              aria-label="Toggle shuffle"
              aria-pressed={shuffle}
            >
              <Shuffle className="h-4 w-4" />
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.86 }}
              onClick={onPrev}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-text transition-colors hover:bg-ev-hover"
              aria-label="Previous track"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 500, damping: 26 }}
              onClick={onTogglePlay}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-ev-play-bg text-ev-play-ink shadow-md hover:opacity-95"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={isPlaying ? 'pause' : 'play'}
                  initial={{ scale: 0.72, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.72, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  className="flex items-center justify-center"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="h-5 w-5 fill-current ml-0.5" />
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.86 }}
              onClick={onNext}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-text transition-colors hover:bg-ev-hover"
              aria-label="Next track"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.88 }}
              onClick={onCycleRepeat}
              className={`hidden h-10 w-10 items-center justify-center rounded-xl transition-colors sm:flex ${
                repeatMode !== 'off'
                  ? 'text-ev-accent bg-ev-accent/12'
                  : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
              }`}
              aria-label={`Repeat mode: ${repeatMode}`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-4 w-4" />
              ) : (
                <Repeat className="h-4 w-4" />
              )}
            </motion.button>

            {onToggleFloatingMiniPlayer && (
              <button
                type="button"
                onClick={onToggleFloatingMiniPlayer}
                aria-label="Toggle Picture-in-Picture lyrics (stays on top of every app)"
                aria-pressed={floatingMiniPlayerOpen}
                title="Picture-in-Picture (Always on Top)"
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors md:hidden ${
                  floatingMiniPlayerOpen
                    ? 'bg-ev-accent/15 text-ev-accent ring-1 ring-ev-accent/35'
                    : 'text-ev-muted hover:bg-ev-hover hover:text-ev-accent'
                }`}
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenFullscreenLyrics?.()}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent md:hidden"
              aria-label="Open fullscreen lyrics"
              title="Fullscreen Lyrics (L)"
            >
              <MicVocal className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onToggleInspector('queue')}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent md:hidden"
              aria-label="Open up next queue"
              title="Queue"
            >
              <ListMusic className="h-4 w-4" />
            </button>
          </div>

          <div className="hidden w-full items-center gap-2.5 md:flex">
            <span className="font-mono-tabular w-10 text-right text-[11px] text-ev-muted">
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
              className="ev-slider h-4 flex-1"
              style={{
                backgroundImage: `linear-gradient(to right, var(--ev-accent) 0%, var(--ev-accent) ${progressPct}%, var(--ev-slider-track) ${progressPct}%, var(--ev-slider-track) 100%)`,
                backgroundSize: '100% 4px',
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
              }}
            />
            <span className="font-mono-tabular w-10 text-[11px] text-ev-muted">
              {formatTime(duration)}
            </span>
          </div>
        </div>

        {/* Right: Floating Miniplayer, Lyrics, Queue & Volume */}
        <div className="hidden items-center justify-end gap-1.5 md:flex md:w-[160px] lg:w-[300px]">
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
