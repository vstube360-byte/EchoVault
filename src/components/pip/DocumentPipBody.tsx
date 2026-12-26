import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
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
  AnimatedWordTrack,
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  getStoredShowRomanization,
  resolveActiveLyricState,
  setStoredShowRomanization,
  useLiveLyricTime,
} from '../AnimatedLyricText';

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
  const storeTime = usePlaybackTime();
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

  const liveBaseTime = useLiveLyricTime(
    audioRef,
    isPlaying,
    structuredLyric?.syncMode,
    track?.id
  );
  const effectiveTime = structuredLyric
    ? liveBaseTime + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000
    : liveBaseTime;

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
  } = useMemo(
    () => resolveActiveLyricState(structuredLyric, effectiveTime),
    [structuredLyric, effectiveTime]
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

  const seekWordTo = useCallback(
    (startTime: number) => {
      const offset = structuredLyric ? structuredLyric.offsetMs / 1000 : 0;
      onSeek(Math.max(0, startTime + offset));
    },
    [onSeek, structuredLyric]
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

  const mainWords = activeLine?.words && activeLine.words.length > 0 ? activeLine.words : null;
  const bgWords =
    activeLine?.backgroundWords && activeLine.backgroundWords.length > 0
      ? activeLine.backgroundWords
      : null;
  const romWords = activeLine ? romanizedWordsMap[activeLine.id] : undefined;
  const bgRomWords = activeLine ? bgRomanizedWordsMap[activeLine.id] : undefined;
  const progressPct = duration > 0 ? Math.min(100, (storeTime / duration) * 100) : 0;

  return (
    <div className="ev-cinema-surface relative flex h-screen w-screen flex-col justify-between overflow-hidden bg-[#090A0D] text-white select-none">
      {/* Blurred album artwork backdrop */}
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

      {/* Center Live Animated Lyrics Stage with directional up/down glide */}
      <main className="ev-lyrics-mask relative z-10 flex flex-1 flex-col items-center justify-center overflow-hidden px-4 py-3 text-center">
        {structuredLyric && structuredLyric.lines.length > 0 ? (
          <AnimatePresence mode="wait" initial={false} custom={slideDir}>
            {isInterlude ? (
              <motion.div
                key="dpip-interlude"
                custom={slideDir}
                initial={{ opacity: 0, y: slideDir * 24, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: slideDir * -24, scale: 0.94 }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                className="flex w-full flex-col items-center justify-center gap-3"
              >
                {prevLine && (
                  <div className="w-full truncate text-xs font-medium text-white/32">
                    {prevLine.text}
                  </div>
                )}
                <div className="flex flex-col items-center gap-2.5 py-2">
                  <div className="flex items-center gap-2.5">
                    {[0, 1, 2].map((dot) => (
                      <span
                        key={dot}
                        className="ev-interlude-dot h-2.5 w-2.5 rounded-full bg-white"
                        style={{ animationDelay: `${dot * 0.2}s` }}
                      />
                    ))}
                  </div>
                  <div className="h-[2px] w-28 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full origin-left rounded-full bg-white/80"
                      style={{ transform: `scaleX(${Math.max(0.05, interludeProgress)})` }}
                    />
                  </div>
                </div>
                {nextLine && (
                  <div className="w-full truncate text-xs font-medium text-white/40">
                    {nextLine.text}
                  </div>
                )}
              </motion.div>
            ) : activeLine ? (
              <motion.div
                key={`${track.id}_dpip_${activeLine.id}_${activeLineIndex}`}
                custom={slideDir}
                initial={{ opacity: 0, y: slideDir * 30, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: slideDir * -30, scale: 0.95 }}
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="flex w-full flex-col items-center justify-center gap-2"
              >
                <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/35">
                  {prevLine ? prevLine.text : ''}
                </div>

                <div className="flex min-h-[78px] w-full flex-col items-center justify-center">
                  <div
                    className={`font-display leading-[1.24] tracking-[-0.015em] ${
                      activeLine.isBackgroundOnly
                        ? 'text-[18px] font-semibold text-white/75'
                        : 'text-[23px] font-bold text-white'
                    }`}
                  >
                    {mainWords ? (
                      <AnimatedWordTrack
                        keyPrefix={`dpip_${activeLine.id}_m`}
                        words={mainWords}
                        effectiveTime={effectiveTime}
                        trackActive={isMainTrackActive}
                        isPrimaryMain={!activeLine.isBackgroundOnly}
                        dimClass={activeLine.isBackgroundOnly ? 'text-white/48' : 'text-white/42'}
                        onWordClick={structuredLyric.syncMode !== 'plain' ? seekWordTo : undefined}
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

                  {showRomanization && romWords && romWords.length > 0 && (
                    <div className="mt-1 text-[13px] font-medium text-white/65">
                      <AnimatedWordTrack
                        keyPrefix={`dpip_${activeLine.id}_mr`}
                        words={romWords}
                        effectiveTime={effectiveTime}
                        trackActive={isMainTrackActive}
                        isPrimaryMain={false}
                        dimClass="text-white/40"
                        onWordClick={seekWordTo}
                      />
                    </div>
                  )}

                  {(bgWords || activeLine.backgroundText) && (
                    <div className="font-display mt-1.5 text-[14.5px] font-medium text-white/70">
                      {bgWords ? (
                        <AnimatedWordTrack
                          keyPrefix={`dpip_${activeLine.id}_bg`}
                          words={bgWords}
                          effectiveTime={effectiveTime}
                          trackActive={isBgTrackActive}
                          isPrimaryMain={false}
                          dimClass="text-white/40"
                          onWordClick={structuredLyric.syncMode !== 'plain' ? seekWordTo : undefined}
                        />
                      ) : (
                        <span>{activeLine.backgroundText}</span>
                      )}
                    </div>
                  )}

                  {showRomanization && bgRomWords && bgRomWords.length > 0 && (
                    <div className="mt-0.5 text-[11.5px] text-white/50">
                      <AnimatedWordTrack
                        keyPrefix={`dpip_${activeLine.id}_bgr`}
                        words={bgRomWords}
                        effectiveTime={effectiveTime}
                        trackActive={isBgTrackActive}
                        isPrimaryMain={false}
                        dimClass="text-white/35"
                        onWordClick={seekWordTo}
                      />
                    </div>
                  )}
                </div>

                <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/42">
                  {nextLine ? nextLine.text : ''}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        ) : (
          <div className="flex flex-col items-center gap-3">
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
