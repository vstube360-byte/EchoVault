import React, { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  Heart,
  ListMusic,
  MicVocal,
  Pause,
  Pencil,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LyricRecord, LyricsSourceId, RepeatMode, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { DynamicArtworkPalette } from '../utils/themes';
import { ArtworkTile } from './ArtworkTile';
import { BlurredArtworkBackdrop } from './BlurredArtworkBackdrop';
import { LyricsView } from './LyricsView';

interface NowPlayingOverlayProps {
  isOpen: boolean;
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  dynamicPalette?: DynamicArtworkPalette | null;
  queue: TrackRecord[];
  currentIndex: number;
  isPlaying: boolean;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isFetchingOnlineLyrics?: boolean;
  fetchingSourceLabel?: string | null;
  defaultLyricsSource?: LyricsSourceId;
  failedSources?: LyricsSourceId[];
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  requestedPane?: { pane: 'lyrics' | 'queue'; seq: number } | null;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: (trackId: string) => void;
  onRenameTrack?: (track: TrackRecord) => void;
  onJumpToQueueIndex: (index: number) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  onOpenVersionsModal?: () => void;
  onOpenFullscreenLyrics?: () => void;
}

interface NowPlayingScrubberProps {
  duration: number;
  onSeek: (time: number) => void;
}

const NowPlayingScrubber: React.FC<NowPlayingScrubberProps> = React.memo(({ duration, onSeek }) => {
  const currentTime = usePlaybackTime();
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="mt-5">
      <input
        type="range"
        min={0}
        max={Math.max(1, duration)}
        step={0.1}
        value={Math.min(currentTime, duration || 1)}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        aria-label="Seek audio position"
        className="ev-slider h-5 w-full"
        style={{
          backgroundImage: `linear-gradient(to right, var(--ev-accent) 0%, var(--ev-accent) ${progressPct}%, rgba(255,255,255,0.18) ${progressPct}%, rgba(255,255,255,0.18) 100%)`,
          backgroundSize: '100% 5px',
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center',
        }}
      />
      <div className="mt-1 flex items-center justify-between text-xs font-mono-tabular text-[#989BA6]">
        <span>{formatTime(currentTime)}</span>
        <span>-{formatTime(Math.max(0, duration - currentTime))}</span>
      </div>
    </div>
  );
});

export const NowPlayingOverlay: React.FC<NowPlayingOverlayProps> = React.memo(({
  isOpen,
  track,
  lyric,
  dynamicPalette = null,
  queue,
  currentIndex,
  isPlaying,
  audioRef,
  isFetchingOnlineLyrics = false,
  fetchingSourceLabel = null,
  defaultLyricsSource = 'lrclib',
  failedSources = [],
  duration,
  volume,
  isMuted,
  shuffle,
  repeatMode,
  requestedPane = null,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onRenameTrack,
  onJumpToQueueIndex,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenVersionsModal,
  onOpenFullscreenLyrics,
}) => {
  const [rightTab, setRightTab] = useState<'lyrics' | 'queue'>('lyrics');
  const [mobilePane, setMobilePane] = useState<'player' | 'lyrics' | 'queue'>('player');

  React.useEffect(() => {
    if (!requestedPane) return;
    setRightTab(requestedPane.pane);
    setMobilePane(requestedPane.pane);
  }, [requestedPane]);

  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  return (
    <AnimatePresence>
      {isOpen && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex h-[100dvh] flex-col overflow-hidden bg-[#090A0D] text-[#F2EFEA]"
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
        >
          {/* Extremely blurred album artwork backdrop */}
          <BlurredArtworkBackdrop
            artworkUrl={track.artworkUrl}
            dominantColor={track.dominantColor}
            palette={dynamicPalette}
            isPlaying={isPlaying}
            intensity="stage"
          />

          {/* Top Bar (Swipe down on header to dismiss) */}
          <header
            onTouchStart={(e) => {
              swipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }}
            onTouchEnd={(e) => {
              if (!swipeStart.current) return;
              const dy = e.changedTouches[0].clientY - swipeStart.current.y;
              if (dy > 48) onClose();
              swipeStart.current = null;
            }}
            className="pt-safe-md relative z-10 flex items-center justify-between gap-4 px-5 pb-4 sm:px-8"
          >
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-[#F2EFEA] transition-colors hover:bg-white/[0.14]"
              aria-label="Dismiss Now Playing"
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            <div className="min-w-0 text-center">
              <div className="text-xs font-medium text-[#989BA6]">Now Playing</div>
              <div className="truncate text-sm font-medium text-[#F2EFEA]">{track.album}</div>
            </div>

            {/* Mobile / Portrait Pane Switcher */}
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/30 p-1 lg:hidden">
              {(
                [
                  { id: 'player', label: 'Art' },
                  { id: 'lyrics', label: 'Lyrics' },
                  { id: 'queue', label: 'Queue' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePane(tab.id)}
                  className={`relative rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    mobilePane === tab.id ? 'text-[#F2EFEA]' : 'text-[#989BA6]'
                  }`}
                >
                  {mobilePane === tab.id && (
                    <motion.span
                      layoutId="np-mobile-tab"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-white/15"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              ))}
            </div>

            {/* Desktop / iPad Landscape Right Pane Switcher */}
            <div className="hidden items-center gap-1 rounded-xl border border-white/10 bg-black/35 p-1 lg:flex">
              <button
                type="button"
                onClick={() => setRightTab('lyrics')}
                className={`relative flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'lyrics'
                    ? 'text-[#F2EFEA]'
                    : 'text-[#989BA6] hover:text-[#F2EFEA]'
                }`}
              >
                {rightTab === 'lyrics' && (
                  <motion.span
                    layoutId="np-right-tab"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-white/15"
                    aria-hidden="true"
                  />
                )}
                <MicVocal className="relative z-10 h-3.5 w-3.5 text-ev-accent" />
                <span className="relative z-10">Lyrics</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('queue')}
                className={`relative flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  rightTab === 'queue'
                    ? 'text-[#F2EFEA]'
                    : 'text-[#989BA6] hover:text-[#F2EFEA]'
                }`}
              >
                {rightTab === 'queue' && (
                  <motion.span
                    layoutId="np-right-tab"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-white/15"
                    aria-hidden="true"
                  />
                )}
                <ListMusic className="relative z-10 h-3.5 w-3.5 text-ev-accent" />
                <span className="relative z-10">Up Next</span>
              </button>
            </div>
          </header>

          {/* Main Split-View Body (iPad Landscape 2-column, Portrait tabbed) */}
          <div className="pb-safe-lg relative z-10 mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-8 overflow-hidden px-6 pt-2 lg:grid-cols-12 lg:px-10">
            {/* Left Column: Large Artwork & Tactile Controls */}
            <div
              className={`${
                mobilePane === 'player' ? 'flex' : 'hidden lg:flex'
              } min-h-0 flex-col items-center justify-center overflow-y-auto ev-scroll lg:col-span-5`}
            >
              {/* Swipeable Artwork Frame */}
              <div
                onTouchStart={(e) => {
                  swipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }}
                onTouchEnd={(e) => {
                  if (!swipeStart.current) return;
                  const dx = e.changedTouches[0].clientX - swipeStart.current.x;
                  const dy = e.changedTouches[0].clientY - swipeStart.current.y;
                  if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
                    if (dx < 0) onNext();
                    else onPrev();
                  } else if (dy > 70 && Math.abs(dy) > Math.abs(dx)) {
                    onClose();
                  }
                  swipeStart.current = null;
                }}
                className="w-full max-w-[360px] sm:max-w-[400px]"
              >
                <motion.div
                  animate={{
                    scale: isPlaying ? 1 : 0.92,
                    boxShadow: isPlaying
                      ? '0 32px 80px rgba(0, 0, 0, 0.72)'
                      : '0 18px 44px rgba(0, 0, 0, 0.52)',
                  }}
                  transition={{ type: 'spring', stiffness: 280, damping: 26 }}
                  className="aspect-square w-full overflow-hidden rounded-3xl ring-1 ring-white/12"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={track.id}
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 1.03 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full w-full"
                    >
                      <ArtworkTile
                        src={track.artworkUrl}
                        alt={`${track.title} album art`}
                        title={track.title}
                        dominantColor={track.dominantColor}
                        iconSize="lg"
                        className="h-full w-full"
                      />
                    </motion.div>
                  </AnimatePresence>
                </motion.div>

                {/* Track Title, Artist, Favorite */}
                <div className="mt-6 flex items-start justify-between gap-4">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={track.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="min-w-0 flex-1"
                    >
                      <h2 className="font-display truncate text-2xl font-bold tracking-tight text-[#F2EFEA]">
                        {track.title}
                      </h2>
                      <p className="mt-1 truncate text-sm text-[#989BA6]">
                        {track.artist} · {track.format}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                  <div className="flex shrink-0 items-center gap-2">
                    {onRenameTrack && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.85 }}
                        onClick={() => onRenameTrack(track)}
                        className="flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-white/10 bg-white/[0.05] text-[#C8CBD4] transition-colors hover:bg-white/[0.12] hover:text-[#F2EFEA]"
                        aria-label="Rename song"
                        title="Rename song"
                      >
                        <Pencil className="h-4 w-4" />
                      </motion.button>
                    )}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.85 }}
                      onClick={() => onToggleFavorite(track.id)}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.05] text-[#F2EFEA] transition-colors hover:bg-white/[0.12]"
                      aria-label={track.isFavorite ? 'Remove favorite' : 'Add favorite'}
                    >
                      <motion.span
                        key={track.isFavorite ? 'fav' : 'unfav'}
                        initial={track.isFavorite ? { scale: 0.65 } : false}
                        animate={{ scale: 1 }}
                        transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                        className="flex items-center justify-center"
                      >
                        <Heart
                          className={`h-5 w-5 transition-colors ${
                            track.isFavorite ? 'fill-ev-accent text-ev-accent' : ''
                          }`}
                        />
                      </motion.span>
                    </motion.button>
                  </div>
                </div>

                <NowPlayingScrubber duration={duration} onSeek={onSeek} />

                {/* Tactile Transport Row */}
                <div className="mt-4 flex items-center justify-between gap-2">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={onToggleShuffle}
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-colors ${
                      shuffle
                        ? 'bg-ev-accent/20 text-ev-accent'
                        : 'text-[#989BA6] hover:bg-white/[0.08] hover:text-[#F2EFEA]'
                    }`}
                    aria-label="Toggle shuffle"
                    aria-pressed={shuffle}
                  >
                    <Shuffle className="h-5 w-5" />
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.86 }}
                    onClick={onPrev}
                    className="flex h-14 w-14 items-center justify-center rounded-2xl text-[#F2EFEA] transition-colors hover:bg-white/[0.08]"
                    aria-label="Previous track"
                  >
                    <SkipBack className="h-6 w-6 fill-current" />
                  </motion.button>

                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.9 }}
                    transition={{ type: 'spring', stiffness: 480, damping: 24 }}
                    onClick={onTogglePlay}
                    className="flex h-16 w-16 items-center justify-center rounded-full bg-[#F2EFEA] text-[#090A0D] shadow-xl hover:bg-white"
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
                          <Pause className="h-7 w-7 fill-current" />
                        ) : (
                          <Play className="h-7 w-7 fill-current ml-0.5" />
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.86 }}
                    onClick={onNext}
                    className="flex h-14 w-14 items-center justify-center rounded-2xl text-[#F2EFEA] transition-colors hover:bg-white/[0.08]"
                    aria-label="Next track"
                  >
                    <SkipForward className="h-6 w-6 fill-current" />
                  </motion.button>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={onCycleRepeat}
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-colors ${
                      repeatMode !== 'off'
                        ? 'bg-ev-accent/20 text-ev-accent'
                        : 'text-[#989BA6] hover:bg-white/[0.08] hover:text-[#F2EFEA]'
                    }`}
                    aria-label={`Repeat: ${repeatMode}`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="h-5 w-5" />
                    ) : (
                      <Repeat className="h-5 w-5" />
                    )}
                  </motion.button>
                </div>

                {/* Volume Slider */}
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-[#989BA6] hover:text-[#F2EFEA]"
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
                    aria-label="Volume level"
                    className="ev-slider h-5 flex-1"
                    style={{
                      backgroundImage: `linear-gradient(to right, #F2EFEA 0%, #F2EFEA ${
                        (isMuted ? 0 : volume) * 100
                      }%, rgba(255,255,255,0.18) ${(isMuted ? 0 : volume) * 100}%, rgba(255,255,255,0.18) 100%)`,
                      backgroundSize: '100% 4px',
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'center',
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Right Column: Synchronized Lyrics OR Up Next Queue */}
            <div
              className={`${
                mobilePane !== 'player' ? 'flex' : 'hidden lg:flex'
              } h-full min-h-0 flex-col overflow-hidden rounded-3xl border border-white/[0.12] bg-black/42 p-5 sm:p-6 lg:col-span-7`}
            >
              {(mobilePane === 'lyrics' || (mobilePane === 'player' && rightTab === 'lyrics')) ? (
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
                  onOpenFullscreenLyrics={
                    onOpenFullscreenLyrics
                      ? () => {
                          onClose();
                          onOpenFullscreenLyrics();
                        }
                      : undefined
                  }
                  cinemaMode
                />
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="shrink-0 border-b border-white/[0.08] pb-3.5">
                    <h3 className="font-display text-base font-semibold text-[#F2EFEA]">
                      Up Next
                    </h3>
                    <p className="mt-0.5 text-xs text-[#989BA6] tabular-nums">
                      {queue.length} {queue.length === 1 ? 'track' : 'tracks'} in queue
                    </p>
                  </div>
                  <div className="ev-scroll mt-3 min-h-0 flex-1 space-y-1.5 overflow-y-auto touch-pan-y pr-1">
                    {queue.map((item, idx) => {
                      const isActive = idx === currentIndex;
                      return (
                        <button
                          key={`${item.id}_np_${idx}`}
                          type="button"
                          onClick={() => onJumpToQueueIndex(idx)}
                          className={`flex w-full items-center gap-3.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            isActive
                              ? 'bg-ev-accent/18 text-[#F2EFEA]'
                              : 'hover:bg-white/[0.06] text-[#F2EFEA]/85'
                          }`}
                        >
                          <ArtworkTile
                            src={item.artworkUrl}
                            alt={item.title}
                            dominantColor={item.dominantColor}
                            iconSize="sm"
                            className="h-11 w-11 shrink-0 rounded-xl"
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-sm font-medium ${
                                isActive ? 'text-ev-accent' : 'text-[#F2EFEA]'
                              }`}
                            >
                              {item.title}
                            </div>
                            <div className="truncate text-xs text-[#989BA6]">
                              {item.artist} · {item.album}
                            </div>
                          </div>
                          <span className="flex items-center gap-2 font-mono-tabular text-xs text-[#989BA6]">
                            {isActive && (
                              <span
                                className={`ev-eq ${isPlaying ? 'ev-eq--playing' : 'ev-eq--paused'}`}
                                aria-label={isPlaying ? 'Playing' : 'Paused'}
                              >
                                <span className="ev-eq-bar" />
                                <span className="ev-eq-bar" />
                                <span className="ev-eq-bar" />
                              </span>
                            )}
                            {formatTime(item.duration)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
