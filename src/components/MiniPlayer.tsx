import React, { useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronUp,
  Heart,
  ListMusic,
  MicVocal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BeatAnimationTrack, RepeatMode, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { ArtworkTile } from './ArtworkTile';
import { MiniCircularWaveIcon } from './CircularWaveVisualizer';

interface MiniPlayerProps {
  track: TrackRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  isPlaying: boolean;
  visualizerOpen: boolean;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  inspectorOpen: boolean;
  inspectorMode: 'library' | 'queue' | 'lyrics';
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: (trackId: string) => void;
  onOpenNowPlaying: () => void;
  onOpenVisualizer: () => void;
  onToggleInspector: (mode: 'queue' | 'lyrics') => void;
}

export const MiniPlayer: React.FC<MiniPlayerProps> = React.memo(({
  track,
  audioRef,
  preloadedAnimation = null,
  isPlaying,
  visualizerOpen,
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
  onToggleFavorite,
  onOpenNowPlaying,
  onOpenVisualizer,
  onToggleInspector,
}) => {
  const currentTime = usePlaybackTime();
  const touchStartY = useRef<number | null>(null);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  if (!track) {
    return (
      <footer className="pb-safe-sm relative z-30 border-t border-ev-border bg-ev-sidebar/95 px-5 pt-3 backdrop-blur-xl transition-colors duration-200">
        <div className="flex h-12 items-center justify-between text-xs text-ev-muted">
          <span>Select a track from your offline library to start listening.</span>
          <span className="hidden sm:inline">Space to Play/Pause · Arrow keys to seek</span>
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
      className="pb-safe relative z-30 border-t border-ev-border bg-ev-sidebar/95 backdrop-blur-2xl select-none transition-colors duration-200"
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
            <motion.button
              type="button"
              whileTap={{ scale: 0.84 }}
              onClick={() => onToggleFavorite(track.id)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text sm:h-11 sm:w-11"
              aria-label={track.isFavorite ? 'Remove favorite' : 'Mark favorite'}
              title={track.isFavorite ? 'Remove from Favorites' : 'Like Song'}
            >
              <motion.span
                key={track.isFavorite ? 'fav' : 'unfav'}
                initial={track.isFavorite ? { scale: 0.7 } : false}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                className="flex items-center justify-center"
              >
                <Heart
                  className={`h-4 w-4 transition-colors ${track.isFavorite ? 'fill-ev-accent text-ev-accent' : ''}`}
                />
              </motion.span>
            </motion.button>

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

            <button
              type="button"
              onClick={() => onToggleInspector('lyrics')}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent md:hidden"
              aria-label="Open synchronized lyrics"
              title="Lyrics"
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

        {/* Right: Lyrics, Queue & Volume */}
        <div className="hidden items-center justify-end gap-1.5 md:flex md:w-[110px] lg:w-[260px]">
          <button
            type="button"
            onClick={() => onToggleInspector('lyrics')}
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
              inspectorOpen && inspectorMode === 'lyrics'
                ? 'bg-ev-accent/15 text-ev-accent'
                : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
            }`}
            aria-label="Toggle live lyrics panel"
            title="Live Lyrics (L)"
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
