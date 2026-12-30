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
import { ArtworkTile } from '../ArtworkTile';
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
      {/* Blurred album artwork backdrop */}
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
              background: `radial-gradient(circle at 25% 20%, ${track.dominantColor || '#4B3A2A'}, #090A0D 78%)`,
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/52 via-black/42 to-black/78" />
      </div>

      {/* Top Track Header */}
      <header className="relative z-10 flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ArtworkTile
            src={track.artworkUrl}
            alt={track.title}
            dominantColor={track.dominantColor}
            iconSize="sm"
            className="h-9 w-9 shrink-0 rounded-lg shadow-md"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-white">{track.title}</div>
            <div className="truncate text-[11px] text-white/65">{track.artist}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRom}
              aria-label="Toggle romanized lyrics"
              title="Toggle romanization"
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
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
            aria-label="Return to fullscreen lyrics"
            title="Expand in main window"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-4 w-4" />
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
      <footer className="relative z-10 border-t border-white/10 bg-black/26 px-3.5 pb-3 pt-2">
        <PipScrubber duration={duration} onSeek={onSeek} />

        <div className="mt-1 flex items-center justify-center gap-2.5">
          <button
            type="button"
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
          </button>
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#090A0D] shadow-lg transition-opacity hover:opacity-95"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next track"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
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
          </button>
        </div>
      </footer>
    </div>
  );
};
