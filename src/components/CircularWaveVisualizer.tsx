import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Crown,
  Heart,
  Loader2,
  Maximize2,
  MicVocal,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import { BeatAnimationTrack, LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { DynamicArtworkPalette } from '../utils/themes';
import { BlurredArtworkBackdrop } from './BlurredArtworkBackdrop';
import { LyricsView } from './LyricsView';
import {
  buildPalette,
  VisualMode,
  VisualThemeId,
} from './visualizer/visualizerTheme';
import { MiniCircularWaveIcon } from './visualizer/MiniCircularWaveIcon';
import { CircularWaveStage } from './visualizer/CircularWaveStage';

export type { VisualMode, VisualThemeId };
export { MiniCircularWaveIcon, CircularWaveStage };

interface CircularWaveVisualizerProps {
  isOpen: boolean;
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  dynamicPalette?: DynamicArtworkPalette | null;
  isPreloadingTrack?: boolean;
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
  onOpenFullscreenLyrics: () => void;
}

export const CircularWaveVisualizer: React.FC<CircularWaveVisualizerProps> = React.memo(({
  isOpen,
  track,
  lyric,
  audioRef,
  preloadedAnimation = null,
  dynamicPalette = null,
  isPreloadingTrack = false,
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
  onOpenFullscreenLyrics,
}) => {
  const currentTime = usePlaybackTime();
  const fpsBadgeRef = useRef<HTMLSpanElement | null>(null);

  const [visualMode, setVisualMode] = useState<VisualMode>('drift');
  const [themeId, setThemeId] = useState<VisualThemeId>('track');

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const activePalette = buildPalette(
    themeId,
    track?.dominantColor,
    dynamicPalette?.artPrimary
  );

  if (typeof document === 'undefined') return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return createPortal(
    <AnimatePresence>
      {isOpen && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[9995] flex h-[100dvh] flex-col overflow-hidden bg-[#060608] text-white select-none"
        >
          {/* Extremely Blurred Song Artwork Theme Backdrop */}
          <BlurredArtworkBackdrop
            artworkUrl={track.artworkUrl}
            dominantColor={track.dominantColor}
            palette={dynamicPalette}
            isPlaying={isPlaying}
            intensity="stage"
          />

          {/* Top Bar */}
          <div className="pt-safe relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 pb-3.5 sm:px-8">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-black/25">
                <Waves className="h-4 w-4" style={{ color: activePalette.accent }} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tracking-wide text-white">
                    {combineCircleAndLyrics ? 'Circle + Lyrics' : 'Music Circle'}
                  </span>
                  <span className="text-[11px] font-mono-tabular text-white/70">
                    {!preloadedAnimation && isPreloadingTrack && (
                      <Loader2 className="mr-1 inline h-2.5 w-2.5 animate-spin" />
                    )}
                    <span ref={fpsBadgeRef}>60 FPS</span>
                    {' · '}
                    {preloadedAnimation ? 'Preloaded' : 'Live'}
                  </span>
                </div>
                <div className="text-[11px] text-white/65">
                  {track.title} · {track.artist}
                </div>
              </div>
            </div>

            {/* Mode + Theme + Combine Lyrics Controls */}
            <div className="hidden items-center gap-2 md:flex">
              <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-black/25 p-1">
                {(
                  [
                    { id: 'drift', label: 'Drift', icon: Waves },
                    { id: 'crown', label: 'Crown', icon: Crown },
                    { id: 'tunnel', label: 'Tunnel', icon: Radio },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setVisualMode(id)}
                    className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                      visualMode === id
                        ? 'bg-white text-black shadow'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-black/25 p-1">
                {(
                  [
                    { id: 'track', label: 'Artwork' },
                    { id: 'crimson', label: 'Blood' },
                    { id: 'mono', label: 'Obsidian' },
                    { id: 'violet', label: 'Dusk' },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setThemeId(id)}
                    className={`flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      themeId === id
                        ? 'bg-white text-black shadow'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleCombineCircleAndLyrics}
                aria-pressed={combineCircleAndLyrics}
                className={`flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  combineCircleAndLyrics
                    ? 'border-ev-accent/60 bg-ev-accent/25 text-white'
                    : 'border-white/15 bg-black/25 text-white/85 hover:bg-white/15 hover:text-white'
                }`}
                title="Combine Music Circle with Lyrics"
              >
                <MicVocal className="h-4 w-4 text-ev-accent" />
                <span>{combineCircleAndLyrics ? 'Lyrics On' : 'With Lyrics'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullscreenLyrics();
                }}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black/25 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                aria-label="Open fullscreen lyrics"
                title="Fullscreen Lyrics"
              >
                <Maximize2 className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black/25 text-white/90 transition hover:bg-white/15 hover:text-white"
                aria-label="Close circular visualizer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Center Stage */}
          {combineCircleAndLyrics ? (
            <div className="relative z-10 mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden px-4 sm:px-8 lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:gap-8">
              <div className="flex shrink-0 items-center justify-center lg:col-span-5 lg:h-full">
                <div className="h-[220px] w-[220px] sm:h-[270px] sm:w-[270px] lg:h-[440px] lg:w-[440px]">
                  <CircularWaveStage
                    isActive={isOpen}
                    track={track}
                    audioRef={audioRef}
                    preloadedAnimation={preloadedAnimation}
                    isPlaying={isPlaying}
                    visualMode={visualMode}
                    themeId={themeId}
                    accentColorOverride={dynamicPalette?.artPrimary}
                    maxStageSize={460}
                    fpsBadgeRef={fpsBadgeRef}
                  />
                </div>
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/12 bg-black/40 p-4 sm:p-6 lg:col-span-7">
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
                  onOpenFullscreenLyrics={() => {
                    onClose();
                    onOpenFullscreenLyrics();
                  }}
                  cinemaMode
                />
              </div>
            </div>
          ) : (
            <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4">
              <CircularWaveStage
                isActive={isOpen}
                track={track}
                audioRef={audioRef}
                preloadedAnimation={preloadedAnimation}
                isPlaying={isPlaying}
                visualMode={visualMode}
                themeId={themeId}
                accentColorOverride={dynamicPalette?.artPrimary}
                maxStageSize={660}
                fpsBadgeRef={fpsBadgeRef}
              />
            </div>
          )}

          {/* Mobile & Portrait iPad Mode + Theme Touch Switcher */}
          <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-center gap-2 px-4 pt-2 pb-1 md:hidden">
            <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-black/25 p-1">
              {(
                [
                  { id: 'drift', label: 'Drift' },
                  { id: 'crown', label: 'Crown' },
                  { id: 'tunnel', label: 'Tunnel' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVisualMode(id)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    visualMode === id ? 'bg-white text-black shadow' : 'text-white/80'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-black/25 p-1">
              {(
                [
                  { id: 'track', label: 'Artwork' },
                  { id: 'crimson', label: 'Blood' },
                  { id: 'mono', label: 'Obsidian' },
                  { id: 'violet', label: 'Dusk' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setThemeId(id)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    themeId === id ? 'bg-white text-black shadow' : 'text-white/80'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Bottom Controls Strip */}
          <div className="pb-safe-md relative z-10 mx-auto w-full max-w-2xl shrink-0 px-6 pt-2">
            <div className="mb-2.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate text-base font-semibold text-white">{track.title}</div>
                <div className="truncate text-xs text-white/70">
                  {track.artist} · {track.album}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onToggleFavorite(track.id)}
                className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/25 text-white/85 transition hover:bg-white/15"
                aria-label={track.isFavorite ? 'Remove favorite' : 'Mark favorite'}
              >
                <Heart
                  className={`h-4 w-4 ${
                    track.isFavorite ? 'fill-ev-accent text-ev-accent' : ''
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-3">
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
                aria-label="Seek track"
                style={{
                  backgroundImage: `linear-gradient(to right, var(--ev-accent) 0%, var(--ev-accent) ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%, rgba(255,255,255,0.22) 100%)`,
                  backgroundSize: '100% 4px',
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: 'center',
                }}
                className="ev-slider h-5 flex-1 cursor-pointer"
              />
              <span className="font-mono-tabular w-10 text-[11px] text-white/70">
                {formatTime(duration)}
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={onPrev}
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/10"
                aria-label="Previous track"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className="flex h-13 w-13 cursor-pointer items-center justify-center rounded-full bg-white text-black shadow-xl transition hover:scale-105 active:scale-95"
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
                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/10"
                aria-label="Next track"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
});
