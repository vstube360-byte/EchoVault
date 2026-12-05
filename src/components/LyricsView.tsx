import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Globe,
  Languages,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { downloadLyricsFile, LyricDownloadFormat } from '../utils/lyricsParser';
import {
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from '../utils/romanize';
import { usePlaybackTime } from '../utils/backgroundStore';

interface LyricsViewProps {
  track: TrackRecord;
  lyric: LyricRecord | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying?: boolean;
  isFetchingOnlineLyrics?: boolean;
  onSeek: (time: number) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (track: TrackRecord) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  compact?: boolean;
  cinemaMode?: boolean;
}

const DEFAULT_LYRIC_LEAD_SEC = 0.28;

export const LyricsView: React.FC<LyricsViewProps> = React.memo(({
  track,
  lyric,
  audioRef,
  isPlaying = false,
  isFetchingOnlineLyrics = false,
  onSeek,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  compact = false,
  cinemaMode = false,
}) => {
  const storeTime = usePlaybackTime();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const userScrollingUntilRef = useRef<number>(0);
  const manualScrollTimerRef = useRef<number | null>(null);

  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [isUserReading, setIsUserReading] = useState(false);
  const [liveTime, setLiveTime] = useState(storeTime);

  // Sample audio.currentTime smoothly via rAF so synced lyrics never wait ~250ms for HTML5 timeupdate
  useEffect(() => {
    setLiveTime(storeTime);
  }, [storeTime, track.id]);

  useEffect(() => {
    if (!isPlaying || !audioRef?.current || !lyric || lyric.syncMode === 'plain') {
      return;
    }

    let rafId = 0;
    let lastUpdate = 0;

    const syncTick = (now: number) => {
      const el = audioRef.current;
      if (el && now - lastUpdate >= 30) {
        lastUpdate = now;
        setLiveTime(el.currentTime);
      }
      rafId = window.requestAnimationFrame(syncTick);
    };

    rafId = window.requestAnimationFrame(syncTick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, audioRef, lyric, track.id]);
  const [showRomanization, setShowRomanization] = useState<boolean>(() => {
    try {
      return localStorage.getItem('echovault_romanize_v1') !== 'false';
    } catch {
      return true;
    }
  });

  const toggleRomanization = () => {
    setShowRomanization((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('echovault_romanize_v1', String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  };

  const { hasOtherLanguageLyrics, romanizedMap } = useMemo(() => {
    const map: Record<string, string> = {};
    if (!lyric || lyric.lines.length === 0) {
      return { hasOtherLanguageLyrics: false, romanizedMap: map };
    }

    const fullText = lyric.lines.map((l) => l.text).join('\n');
    const isJapanese = hasJapaneseKana(fullText);
    let foundNonLatin = false;

    for (const line of lyric.lines) {
      if (line.romanized) {
        map[line.id] = line.romanized;
        foundNonLatin = true;
      } else if (hasNonLatinScript(line.text)) {
        foundNonLatin = true;
        const offlineRom = romanizeText(line.text, { isJapanese });
        if (offlineRom) {
          map[line.id] = offlineRom;
        }
      }
    }

    return { hasOtherLanguageLyrics: foundNonLatin, romanizedMap: map };
  }, [lyric]);

  const effectiveTime = useMemo(() => {
    const baseTime = isPlaying && audioRef?.current ? liveTime : storeTime;
    if (!lyric) return baseTime;
    return baseTime + DEFAULT_LYRIC_LEAD_SEC - lyric.offsetMs / 1000;
  }, [isPlaying, audioRef, liveTime, storeTime, lyric]);

  const activeLineIndex = useMemo(() => {
    if (!lyric || lyric.syncMode === 'plain') return -1;
    let idx = -1;
    for (let i = 0; i < lyric.lines.length; i++) {
      const line = lyric.lines[i];
      if (line.startTime >= 0 && effectiveTime >= line.startTime) {
        idx = i;
      }
    }
    return idx;
  }, [lyric, effectiveTime]);

  // Detect instrumental gap before first line or between active line and next line
  const interludeInfo = useMemo(() => {
    if (!lyric || lyric.syncMode === 'plain' || lyric.lines.length === 0) return null;
    const firstStart = lyric.lines[0].startTime;
    if (activeLineIndex === -1 && firstStart > 1.2 && effectiveTime < firstStart) {
      return {
        afterIndex: -1,
        progress: Math.min(1, Math.max(0, effectiveTime / firstStart)),
      };
    }
    if (activeLineIndex >= 0 && activeLineIndex < lyric.lines.length - 1) {
      const cur = lyric.lines[activeLineIndex];
      const next = lyric.lines[activeLineIndex + 1];
      const gap = next.startTime - cur.endTime;
      if (gap >= 2.2 && effectiveTime > cur.endTime + 0.15 && effectiveTime < next.startTime) {
        return {
          afterIndex: activeLineIndex,
          progress: Math.min(1, Math.max(0, (effectiveTime - cur.endTime) / gap)),
        };
      }
    }
    return null;
  }, [lyric, activeLineIndex, effectiveTime]);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    userScrollingUntilRef.current = 0;
    setIsUserReading(false);
    setDownloadMenuOpen(false);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
      manualScrollTimerRef.current = null;
    }
  }, [track.id]);

  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current !== null) {
        window.clearTimeout(manualScrollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activeLineIndex < 0) return;
    if (Date.now() < userScrollingUntilRef.current) return;

    const container = scrollContainerRef.current;
    const activeEl = lineRefs.current[activeLineIndex];
    if (!container || !activeEl || container.clientHeight === 0) return;

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const activeCenter =
      activeRect.top - containerRect.top + container.scrollTop + activeRect.height / 2;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetScrollTop = Math.max(
      0,
      Math.min(maxScroll, activeCenter - container.clientHeight / 2)
    );

    container.scrollTo({
      top: targetScrollTop,
      behavior: 'smooth',
    });
  }, [activeLineIndex, isUserReading, lyric?.updatedAt, track.id]);

  const handleManualScrollIntent = () => {
    userScrollingUntilRef.current = Date.now() + 4000;
    setIsUserReading(true);
    if (manualScrollTimerRef.current !== null) {
      window.clearTimeout(manualScrollTimerRef.current);
    }
    manualScrollTimerRef.current = window.setTimeout(() => {
      if (Date.now() >= userScrollingUntilRef.current - 50) {
        setIsUserReading(false);
      }
      manualScrollTimerRef.current = null;
    }, 4050);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportLyricFile(file, track.id);
    }
    e.target.value = '';
  };

  const handleDownload = (format: LyricDownloadFormat) => {
    if (!lyric) return;
    downloadLyricsFile(lyric, track, format);
    setDownloadMenuOpen(false);
  };

  const syncLabel = lyric
    ? lyric.syncMode === 'word'
      ? 'Word-synced'
      : lyric.syncMode === 'line'
        ? 'Line-synced'
        : 'Unsynced text'
    : 'No lyrics attached';

  const textPrimary = cinemaMode ? 'text-[#F2EFEA]' : 'text-ev-text';
  const textMuted = cinemaMode ? 'text-[#A4A8B3]' : 'text-ev-muted';
  const borderClass = cinemaMode ? 'border-white/[0.1]' : 'border-ev-border';
  const chipBg = cinemaMode
    ? 'border-white/12 bg-white/[0.06] text-[#F2EFEA] hover:bg-white/[0.14]'
    : 'border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover';

  const renderInterlude = (progress: number) => (
    <div className="flex items-center gap-2 px-3 py-2" aria-label="Instrumental interlude">
      {[0, 1, 2].map((dotIdx) => {
        const threshold = (dotIdx + 1) / 3;
        const filled = progress >= threshold - 0.15;
        return (
          <span
            key={dotIdx}
            className="ev-interlude-dot h-2 w-2 rounded-full bg-ev-accent"
            style={{
              animationDelay: `${dotIdx * 0.22}s`,
              opacity: filled ? 0.95 : 0.35,
            }}
          />
        );
      })}
    </div>
  );

  return (
    <div className={`flex h-full min-h-0 flex-col ${cinemaMode ? 'ev-cinema-surface' : ''}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".ttml,.lrc,.srt,.txt,.xml"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Import lyric file"
      />

      {/* Top Lyric Utility Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-2.5 border-b pb-3.5 ${borderClass}`}>
        <div className="min-w-0">
          <div className={`flex items-center gap-2 text-xs ${textMuted}`}>
            <span className={`font-medium ${textPrimary}`}>Lyrics</span>
            <span aria-hidden="true">·</span>
            <span>{syncLabel}</span>
            {lyric && (
              <>
                <span aria-hidden="true">·</span>
                <span className="uppercase">{lyric.format}</span>
              </>
            )}
          </div>
          {lyric && (
            <p className={`mt-0.5 truncate text-xs opacity-75 ${textMuted}`}>
              {lyric.fileName}
            </p>
          )}
        </div>

        <div className="relative flex flex-wrap items-center gap-1.5">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRomanization}
              aria-pressed={showRomanization}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showRomanization
                  ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent hover:bg-ev-accent/25'
                  : chipBg
              }`}
              title="Show or hide pronunciation guide for non-Latin lyrics"
            >
              <Languages className="h-3.5 w-3.5" />
              <span>Romanize</span>
            </button>
          )}

          <button
            type="button"
            disabled={isFetchingOnlineLyrics}
            onClick={() => onFetchOnlineLyrics(track)}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-ev-accent px-3 py-1.5 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
            title="Recognize song & fetch synced lyrics from LRCLIB"
          >
            {isFetchingOnlineLyrics ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Globe className="h-3.5 w-3.5" />
            )}
            <span>{isFetchingOnlineLyrics ? 'Finding...' : 'Find Lyrics'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${chipBg}`}
            title="Import .ttml, .lrc, .srt, or .txt lyric file"
          >
            <Upload className="h-3.5 w-3.5 text-ev-accent" />
            <span>Import</span>
          </button>

          <button
            type="button"
            onClick={onOpenSyncEditor}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${chipBg}`}
            title="Open manual Sync Lyrics studio"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-ev-accent" />
            <span>Edit</span>
          </button>

          {lyric && (
            <>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setDownloadMenuOpen((v) => !v)}
                  className={`flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                  aria-label="Download lyrics"
                  aria-expanded={downloadMenuOpen}
                  title="Download lyrics (.lrc, .ttml, .srt, .txt)"
                >
                  <Download className="h-3.5 w-3.5 text-ev-accent" />
                </button>

                {downloadMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setDownloadMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="absolute right-0 top-11 z-40 w-48 rounded-xl border border-ev-border bg-ev-elevated p-1.5 shadow-2xl">
                      <div className="px-2.5 py-1 text-[11px] font-medium text-ev-muted">
                        Download Lyrics
                      </div>
                      {(
                        [
                          { fmt: 'lrc', label: 'Synced LRC (.lrc)' },
                          { fmt: 'ttml', label: 'Word TTML (.ttml)' },
                          { fmt: 'srt', label: 'SubRip (.srt)' },
                          { fmt: 'txt', label: 'Plain Text (.txt)' },
                        ] as Array<{ fmt: LyricDownloadFormat; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.fmt}
                          type="button"
                          onClick={() => handleDownload(opt.fmt)}
                          className="flex min-h-[36px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                        >
                          <span>{opt.label}</span>
                          <Download className="h-3.5 w-3.5 text-ev-accent" />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => onRemoveLyrics(track.id)}
                className={`flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border transition-colors hover:border-red-400/35 hover:bg-red-500/12 hover:text-red-400 ${chipBg}`}
                aria-label="Remove lyrics"
                title="Remove lyrics from track"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Timing Offset Bar (when synced lyrics exist) */}
      {lyric && lyric.syncMode !== 'plain' && (
        <div
          className={`mt-3 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2 ${
            cinemaMode ? 'border-white/[0.08] bg-black/25' : 'border-ev-border bg-ev-elevated/60'
          }`}
        >
          <span className={`text-xs ${textMuted}`}>Timing offset</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs - 200)}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                cinemaMode ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]' : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="Earlier by 200 milliseconds"
              title="-200 ms"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className={`font-mono-tabular min-w-[74px] text-center text-xs font-medium ${textPrimary}`}>
              {lyric.offsetMs > 0 ? `+${lyric.offsetMs}` : lyric.offsetMs} ms
            </span>
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs + 200)}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                cinemaMode ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]' : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="Later by 200 milliseconds"
              title="+200 ms"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {lyric.offsetMs !== 0 && (
              <button
                type="button"
                onClick={() => onUpdateOffset(track.id, 0)}
                className={`ml-1 flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${textMuted} hover:bg-ev-hover`}
                aria-label="Reset timing offset"
                title="Reset to 0 ms"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Online Lookup Active Banner */}
      {isFetchingOnlineLyrics && (
        <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-ev-accent/35 bg-ev-accent/10 px-3.5 py-2.5 text-xs font-medium text-ev-accent">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span>Recognizing song and fetching lyrics across LRCLIB, NetEase, Kugou & Lyrics.ovh...</span>
        </div>
      )}

      {/* Lyrics Body */}
      {!lyric || lyric.lines.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <div className={`mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border ${borderClass} ${cinemaMode ? 'bg-white/[0.05]' : 'bg-ev-elevated'}`}>
            <FileText className="h-5 w-5 text-ev-accent" />
          </div>
          <h4 className={`font-display text-lg font-semibold ${textPrimary}`}>
            No lyrics stored for this track
          </h4>
          <p className={`mt-1.5 max-w-xs text-sm ${textMuted}`}>
            Fetch synchronized lyrics automatically from LRCLIB, NetEase, Kugou & Lyrics.ovh, or import a .lrc, .ttml, .srt, or .txt file.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={isFetchingOnlineLyrics}
              onClick={() => onFetchOnlineLyrics(track)}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              {isFetchingOnlineLyrics ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Globe className="h-4 w-4" />
              )}
              {isFetchingOnlineLyrics ? 'Finding Lyrics...' : 'Fetch Lyrics Online'}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`min-h-[44px] rounded-xl border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap ${chipBg}`}
            >
              Import File
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onWheel={handleManualScrollIntent}
          onTouchMove={handleManualScrollIntent}
          className="ev-scroll ev-lyrics-mask mt-2 flex-1 overflow-y-auto px-1 py-12 space-y-3"
        >
          {interludeInfo?.afterIndex === -1 && renderInterlude(interludeInfo.progress)}

          {lyric.lines.map((line, idx) => {
            const isActive = idx === activeLineIndex;
            const isPast = activeLineIndex !== -1 && idx < activeLineIndex;
            const distance = activeLineIndex === -1 ? 0 : Math.abs(idx - activeLineIndex);
            const isSeekable = lyric.syncMode !== 'plain' && line.startTime >= 0;

            // Smooth GPU opacity fade without expensive CSS filter: blur() repaints
            const lineOpacity =
              lyric.syncMode === 'plain'
                ? 0.9
                : isActive
                  ? 1
                  : isUserReading
                    ? 0.78
                    : distance === 1
                      ? 0.56
                      : distance === 2
                        ? 0.36
                        : 0.24;

            // Line-level fill progress for line-synced (non-word) tracks
            const lineDur = Math.max(0.25, line.endTime - line.startTime);
            const lineProgress = isActive
              ? Math.min(1, Math.max(0, (effectiveTime - line.startTime) / lineDur))
              : isPast
                ? 1
                : 0;

            return (
              <React.Fragment key={line.id}>
                <button
                  ref={(el) => {
                    lineRefs.current[idx] = el;
                  }}
                  type="button"
                  disabled={!isSeekable}
                  style={{
                    opacity: lineOpacity,
                    transform: isActive ? 'scale(1.015)' : 'scale(0.99)',
                    transformOrigin: 'left center',
                  }}
                  onClick={() => {
                    if (isSeekable) {
                      userScrollingUntilRef.current = 0;
                      setIsUserReading(false);
                      if (manualScrollTimerRef.current !== null) {
                        window.clearTimeout(manualScrollTimerRef.current);
                        manualScrollTimerRef.current = null;
                      }
                      onSeek(Math.max(0, line.startTime + lyric.offsetMs / 1000));
                    }
                  }}
                  className={`group block w-full rounded-2xl px-3.5 py-2.5 text-left transition-[transform,opacity,background-color] duration-150 ease-out ${
                    isSeekable ? 'cursor-pointer hover:opacity-100' : 'cursor-default'
                  } ${
                    isActive
                      ? cinemaMode
                        ? 'bg-white/[0.045]'
                        : 'bg-ev-accent/[0.08]'
                      : cinemaMode
                        ? 'hover:bg-white/[0.04]'
                        : 'hover:bg-ev-hover'
                  }`}
                >
                  <div
                    className={`font-display leading-[1.32] tracking-[-0.01em] ${
                      compact ? 'text-[19px] sm:text-[21px]' : 'text-[24px] md:text-[30px]'
                    } ${isActive ? 'font-bold' : 'font-semibold'}`}
                  >
                    {line.words && line.words.length > 0 ? (
                      <span className="inline-flex flex-wrap gap-x-[0.28em] gap-y-1">
                        {line.words.map((word, wIdx) => {
                          const wordDur = Math.max(0.08, word.endTime - word.startTime);
                          const progress =
                            effectiveTime <= word.startTime
                              ? 0
                              : effectiveTime >= word.endTime
                                ? 1
                                : (effectiveTime - word.startTime) / wordDur;
                          const pct = Math.round(progress * 100);
                          const isWordActive = isActive && progress > 0 && progress < 1;
                          const isWordDone = isActive && progress >= 1;

                          if (!isActive) {
                            return (
                              <span
                                key={`${line.id}_w_${wIdx}`}
                                className={textPrimary}
                              >
                                {word.text}
                              </span>
                            );
                          }

                          // Smooth liquid gradient sweep across each word as it is sung
                          const sweepBg = isWordDone
                            ? `linear-gradient(90deg, var(--ev-word-done) 0%, var(--ev-word-done) 100%)`
                            : isWordActive
                              ? `linear-gradient(90deg, var(--ev-word-lit) 0%, var(--ev-word-lit) ${Math.max(0, pct - 4)}%, var(--ev-word-dim) ${Math.min(100, pct + 14)}%, var(--ev-word-dim) 100%)`
                              : `linear-gradient(90deg, var(--ev-word-dim) 0%, var(--ev-word-dim) 100%)`;

                          return (
                            <span
                              key={`${line.id}_w_${wIdx}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                userScrollingUntilRef.current = 0;
                                setIsUserReading(false);
                                if (manualScrollTimerRef.current !== null) {
                                  window.clearTimeout(manualScrollTimerRef.current);
                                  manualScrollTimerRef.current = null;
                                }
                                onSeek(Math.max(0, word.startTime + lyric.offsetMs / 1000));
                              }}
                              className="ev-word-fill inline-block transition-transform duration-150"
                                style={{
                                  backgroundImage: sweepBg,
                                  transform: isWordActive
                                    ? 'translateY(-2px) scale(1.02)'
                                    : isWordDone
                                      ? 'translateY(-0.5px) scale(1)'
                                      : 'translateY(0px) scale(1)',
                                }}
                              >
                                {word.text}
                              </span>
                            );
                          })}
                        </span>
                      ) : isActive && lyric.syncMode === 'line' ? (
                        <span
                          className="ev-word-fill inline"
                          style={{
                            backgroundImage: `linear-gradient(90deg, var(--ev-word-lit) 0%, var(--ev-word-lit) ${Math.round(
                              lineProgress * 100
                            )}%, var(--ev-word-done) ${Math.min(
                              100,
                              Math.round(lineProgress * 100) + 18
                            )}%, var(--ev-word-dim) 100%)`,
                          }}
                        >
                          {line.text}
                        </span>
                      ) : (
                        <span className={textPrimary}>{line.text}</span>
                      )}
                  </div>

                  {showRomanization && romanizedMap[line.id] && (
                    <div
                      className={`mt-1 leading-snug tracking-[0.01em] ${
                        compact ? 'text-[12.5px] sm:text-[13.5px]' : 'text-[14px] md:text-[16px]'
                      } ${
                        isActive
                          ? cinemaMode
                            ? 'font-medium text-[#E5E8F0]'
                            : 'font-medium text-ev-text/85'
                          : cinemaMode
                            ? 'font-normal text-[#A4A8B3]'
                            : 'font-normal text-ev-muted'
                      }`}
                    >
                      {romanizedMap[line.id]}
                    </div>
                  )}

                  {isSeekable && (
                    <span className={`font-mono-tabular mt-1 block text-[11px] opacity-50 transition-opacity group-hover:opacity-95 ${textMuted}`}>
                      {formatTime(Math.max(0, line.startTime + lyric.offsetMs / 1000))}
                    </span>
                  )}
                </button>

                {interludeInfo?.afterIndex === idx && renderInterlude(interludeInfo.progress)}
              </React.Fragment>
            );
          })}
          <div className="h-24" aria-hidden="true" />
        </div>
      )}
    </div>
  );
});
