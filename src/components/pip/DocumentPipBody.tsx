import React, { useMemo, useState } from 'react';
import {
  Languages,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { LyricRecord, RepeatMode, TrackRecord } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { usePlaybackTime } from '../../utils/backgroundStore';
import { ensureStructuredLyricRecord } from '../../utils/lyricsParser';
import { DynamicArtworkPalette } from '../../utils/themes';
import { ArtworkTile } from '../ArtworkTile';
import { BlurredArtworkBackdrop } from '../BlurredArtworkBackdrop';
import {
  buildLineRomanizationMaps,
  getStoredShowRomanization,
  setStoredShowRomanization,
} from '../AnimatedLyricText';
import { SyncedLyricsList } from '../lyrics/SyncedLyricsList';

export interface DocumentPipBodyProps {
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
  onExpandFullscreen: () => void;
}

const PipScrubber: React.FC<{
  duration: number;
  onSeek: (time: number) => void;
}> = ({ duration, onSeek }) => {
  const storeTime = usePlaybackTime();
  const progressPct = duration > 0 ? Math.min(100, (storeTime / duration) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono-tabular w-9 text-[10.5px] text-white/60">
        {formatTime(storeTime)}
      </span>
      <input
        type="range"
        min={0}
        max={Math.max(1, duration)}
        step={0.1}
        value={Math.min(storeTime, duration || 1)}
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        aria-label="Seek track"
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
  );
};

export const DocumentPipBody: React.FC<DocumentPipBodyProps> = ({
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
  onExpandFullscreen,
}) => {
  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );
  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );
  const [showRomanization, setShowRomanization] = useState<boolean>(() =>
    getStoredShowRomanization()
  );

  const toggleRom = () => {
    setShowRomanization((prev) => {
      const next = !prev;
      setStoredShowRomanization(next);
      return next;
    });
  };

  if (!track) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#090A0D] text-sm text-white/60">
        Select a song to start playing
      </div>
    );
  }

  return (
    <div className="ev-cinema-surface relative flex h-screen w-screen flex-col justify-between overflow-hidden bg-[#090A0D] text-white select-none">
      <BlurredArtworkBackdrop
        artworkUrl={track.artworkUrl}
        dominantColor={track.dominantColor}
        palette={palette}
        isPlaying={isPlaying}
        intensity="stage"
      />

      {/* Top Track Header */}
      <header className="relative z-10 flex items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <ArtworkTile
            src={track.artworkUrl}
            alt={track.title}
            dominantColor={track.dominantColor}
            iconSize="sm"
            className="h-10 w-10 shrink-0 rounded-xl shadow-md"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold leading-tight text-white">
              {track.title}
            </div>
            <div className="truncate text-[11.5px] text-white/65">{track.artist}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRom}
              aria-label="Toggle romanized lyrics"
              title="Toggle romanization"
              className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                showRomanization
                  ? 'bg-white/18 text-white'
                  : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Languages className="h-[18px] w-[18px]" />
            </button>
          )}
          <button
            type="button"
            onClick={onExpandFullscreen}
            aria-label="Return to fullscreen lyrics"
            title="Expand in main window"
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      {/* Center Live Scrollable Animated Lyrics Stage */}
      <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden px-2 py-1">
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
            compact={true}
            cinemaMode={true}
            fullscreenMode={false}
            textPrimary="text-white"
            textMuted="text-white/65"
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <ArtworkTile
              src={track.artworkUrl}
              alt={track.title}
              dominantColor={track.dominantColor}
              iconSize="lg"
              className="h-28 w-28 rounded-2xl shadow-2xl"
            />
            <p className="text-xs text-white/60">No lyrics</p>
          </div>
        )}
      </main>

      {/* Bottom Transport Controls */}
      <footer className="relative z-10 bg-black/22 px-3.5 pb-3 pt-1.5 backdrop-blur-md">
        <PipScrubber duration={duration} onSeek={onSeek} />

        <div className="mt-1 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label="Toggle shuffle"
            aria-pressed={shuffle}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              shuffle
                ? 'bg-white/18 text-white'
                : 'text-white/60 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Shuffle className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white"
          >
            <SkipBack className="h-[18px] w-[18px] fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#090A0D] shadow-lg transition-transform active:scale-95 hover:opacity-95"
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
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white"
          >
            <SkipForward className="h-[18px] w-[18px] fill-current" />
          </button>
          <button
            type="button"
            onClick={onCycleRepeat}
            aria-label={`Repeat mode: ${repeatMode}`}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              repeatMode !== 'off'
                ? 'bg-white/18 text-white'
                : 'text-white/60 hover:bg-white/10 hover:text-white'
            }`}
          >
            {repeatMode === 'one' ? (
              <Repeat1 className="h-4 w-4" />
            ) : (
              <Repeat className="h-4 w-4" />
            )}
          </button>
        </div>
      </footer>
    </div>
  );
};
