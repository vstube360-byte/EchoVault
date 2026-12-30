import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Heart,
  Maximize,
  Minimize,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Waves,
  X,
} from 'lucide-react';
import { BeatAnimationTrack, LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { DynamicArtworkPalette } from '../utils/themes';
import { ArtworkTile } from './ArtworkTile';
import { BlurredArtworkBackdrop } from './BlurredArtworkBackdrop';
import { CircularWaveStage } from './CircularWaveVisualizer';
import { LyricsView } from './LyricsView';

interface FullscreenLyricsOverlayProps {
  isOpen: boolean;
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  dynamicPalette?: DynamicArtworkPalette | null;
  isPlaying: boolean;
  duration: number;
  combineCircleAndLyrics: boolean;
  onToggleCombineCircleAndLyrics: () => void;
  isFetchingOnlineLyrics?: boolean;
  fetchingSourceLabel?: string | null;
  defaultLyricsSource?: LyricsSourceId;
  failedSources?: LyricsSourceId[];
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onToggleFavorite: (trackId: string) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  onOpenVersionsModal?: () => void;
}

const FullscreenLyricsScrubber: React.FC<{
  duration: number;
  onSeek: (time: number) => void;
}> = React.memo(({ duration, onSeek }) => {
  const currentTime = usePlaybackTime();
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="flex w-full items-center gap-3">
      <span className="font-mono-tabular w-10 text-right text-[11px] text-white/70">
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
        className="ev-slider h-5 flex-1"
        style={{
          backgroundImage: `linear-gradient(to right, var(--ev-accent) 0%, var(--ev-accent) ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%, rgba(255,255,255,0.22) 100%)`,
          backgroundSize: '100% 4px',
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center',
        }}
      />
      <span className="font-mono-tabular w-10 text-[11px] text-white/70">
        -{formatTime(Math.max(0, duration - currentTime))}
      </span>
    </div>
  );
});

export const FullscreenLyricsOverlay: React.FC<FullscreenLyricsOverlayProps> = React.memo(({
  isOpen,
  track,
  lyric,
  audioRef,
  preloadedAnimation = null,
  dynamicPalette = null,
  isPlaying,
  duration,
  combineCircleAndLyrics,
  onToggleCombineCircleAndLyrics,
  isFetchingOnlineLyrics = false,
  fetchingSourceLabel = null,
  defaultLyricsSource = 'lrclib',
  failedSources = [],
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleFavorite,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenVersionsModal,
}) => {
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);

  const canNativeFullscreen =
    typeof document !== 'undefined' &&
    typeof document.documentElement?.requestFullscreen === 'function';

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [isOpen, onClose]);

  const handleClose = () => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onClose();
  };

  const toggleNativeFullscreen = () => {
    if (!canNativeFullscreen) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[9996] flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#06070A] text-[#F5F3EE]"
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen Lyrics"
        >
          {/* Edge-to-Edge Extremely Blurred Song Artwork Theme */}
          <BlurredArtworkBackdrop
            artworkUrl={track.artworkUrl}
            dominantColor={track.dominantColor}
            palette={dynamicPalette}
            isPlaying={isPlaying}
            intensity="stage"
          />

          {/* Floating Minimal Top Bar */}
          <header className="pt-safe relative z-20 flex shrink-0 items-center justify-between gap-3 px-5 pb-3 sm:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <ArtworkTile
                src={track.artworkUrl}
                alt={track.title}
                dominantColor={track.dominantColor}
                iconSize="sm"
                className="h-11 w-11 shrink-0 rounded-xl shadow-lg ring-1 ring-white/15"
              />
              <div className="min-w-0">
                <h2 className="font-display truncate text-sm font-semibold text-white sm:text-base">
                  {track.title}
                </h2>
                <p className="truncate text-xs text-white/70">
                  {track.artist}
                  {track.album ? ` · ${track.album}` : ''}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {/* Combine Music Circle + Lyrics Toggle */}
              <button
                type="button"
                onClick={onToggleCombineCircleAndLyrics}
                aria-pressed={combineCircleAndLyrics}
                className={`flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  combineCircleAndLyrics
                    ? 'border-ev-accent/60 bg-ev-accent/25 text-white'
                    : 'border-white/15 bg-black/25 text-white/85 hover:bg-white/15 hover:text-white'
                }`}
                title="Combine Music Circle visualizer with Fullscreen Lyrics"
              >
                <Waves className="h-4 w-4 text-ev-accent" />
                <span className="hidden sm:inline">
                  {combineCircleAndLyrics ? 'Circle On' : 'Add Circle'}
                </span>
              </button>

              {canNativeFullscreen && (
                <button
                  type="button"
                  onClick={toggleNativeFullscreen}
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black/25 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                  aria-label={isNativeFullscreen ? 'Exit browser fullscreen' : 'Enter browser fullscreen'}
                  title={isNativeFullscreen ? 'Exit browser fullscreen' : 'Browser fullscreen'}
                >
                  {isNativeFullscreen ? (
                    <Minimize className="h-4 w-4" />
                  ) : (
                    <Maximize className="h-4 w-4" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleClose}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black/25 text-white/90 transition-colors hover:bg-white/15 hover:text-white"
                aria-label="Close fullscreen lyrics"
                title="Close (Esc)"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>

          {/* Edge-to-Edge Fullscreen Lyrics Body (or Split Circle + Lyrics when combined) */}
          <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden px-4 sm:px-8 lg:px-12">
            {combineCircleAndLyrics ? (
              <div className="mx-auto grid h-full min-h-0 w-full max-w-7xl grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:gap-8">
                {/* Music Circle Stage */}
                <div className="flex shrink-0 items-center justify-center lg:col-span-5 lg:h-full">
                  <div className="h-[220px] w-[220px] sm:h-[260px] sm:w-[260px] lg:h-[420px] lg:w-[420px]">
                    <CircularWaveStage
                      isActive={isOpen}
                      track={track}
                      audioRef={audioRef}
                      preloadedAnimation={preloadedAnimation}
                      isPlaying={isPlaying}
                      visualMode="drift"
                      themeId="track"
                      accentColorOverride={dynamicPalette?.artPrimary}
                      maxStageSize={440}
                    />
                  </div>
                </div>

                {/* Synchronized Fullscreen Lyrics */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:col-span-7">
                  <LyricsView
                    track={track}
                    lyric={lyric}
                    audioRef={audioRef}
                    isPlaying={isPlaying}
                    isFetchingOnlineLyrics={isFetchingOnlineLyrics}
                    fetchingSourceLabel={fetchingSourceLabel}
                    defaultLyricsSource={defaultLyricsSource}
                    failedSources={failedSources}
                    onSeek={onSeek}
                    onImportLyricFile={onImportLyricFile}
                    onFetchOnlineLyrics={onFetchOnlineLyrics}
                    onUpdateOffset={onUpdateOffset}
                    onRemoveLyrics={onRemoveLyrics}
                    onOpenSyncEditor={onOpenSyncEditor}
                    onOpenVersionsModal={onOpenVersionsModal}
                    cinemaMode
                    fullscreenMode
                  />
                </div>
              </div>
            ) : (
              <div className="mx-auto flex h-full min-h-0 w-full max-w-4xl flex-col overflow-hidden">
                <LyricsView
                  track={track}
                  lyric={lyric}
                  audioRef={audioRef}
                  isPlaying={isPlaying}
                  isFetchingOnlineLyrics={isFetchingOnlineLyrics}
                  fetchingSourceLabel={fetchingSourceLabel}
                  defaultLyricsSource={defaultLyricsSource}
                  failedSources={failedSources}
                  onSeek={onSeek}
                  onImportLyricFile={onImportLyricFile}
                  onFetchOnlineLyrics={onFetchOnlineLyrics}
                  onUpdateOffset={onUpdateOffset}
                  onRemoveLyrics={onRemoveLyrics}
                  onOpenSyncEditor={onOpenSyncEditor}
                  onOpenVersionsModal={onOpenVersionsModal}
                  cinemaMode
                  fullscreenMode
                />
              </div>
            )}
          </div>

          {/* Sleek Translucent Bottom Playback Controls */}
          <footer className="pb-safe-md relative z-20 mx-auto w-full max-w-3xl shrink-0 px-5 pt-2 sm:px-8">
            <FullscreenLyricsScrubber duration={duration} onSeek={onSeek} />

            <div className="mt-2 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => onToggleFavorite(track.id)}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                aria-label={track.isFavorite ? 'Remove favorite' : 'Mark favorite'}
              >
                <Heart
                  className={`h-4 w-4 ${
                    track.isFavorite ? 'fill-ev-accent text-ev-accent' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={onPrev}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10"
                aria-label="Previous track"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                className="flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-white text-[#090A0D] shadow-xl transition-transform hover:scale-105 active:scale-95"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-6 w-6 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10"
                aria-label="Next track"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>

              <div className="h-11 w-11" aria-hidden="true" />
            </div>
          </footer>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
});
