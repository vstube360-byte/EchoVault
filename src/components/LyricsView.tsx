import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  Download,
  FileText,
  Globe,
  Languages,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  MoreHorizontal,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { LyricRecord, LyricsSourceId, LyricWord, TrackRecord } from '../types/music';
import {
  downloadLyricsFile,
  ensureStructuredLyricRecord,
  LyricDownloadFormat,
} from '../utils/lyricsParser';
import { getLyricsSourceLabel, LYRICS_SOURCES } from '../utils/onlineLyrics';
import {
  alignRomanizedWords,
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from '../utils/romanize';
import { computeMenuPosition, MenuAnchor } from './lyrics/lyricsMenuUtils';
import { SyncedLyricsList } from './lyrics/SyncedLyricsList';
import { LyricsMenus } from './lyrics/LyricsMenus';

interface LyricsViewProps {
  track: TrackRecord;
  lyric: LyricRecord | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying?: boolean;
  isFetchingOnlineLyrics?: boolean;
  fetchingSourceLabel?: string | null;
  defaultLyricsSource?: LyricsSourceId;
  failedSources?: LyricsSourceId[];
  onSeek: (time: number) => void;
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
  compact?: boolean;
  cinemaMode?: boolean;
  fullscreenMode?: boolean;
}

export const LyricsView: React.FC<LyricsViewProps> = React.memo(({
  track,
  lyric,
  audioRef,
  isPlaying = false,
  isFetchingOnlineLyrics = false,
  fetchingSourceLabel = null,
  defaultLyricsSource = 'lrclib',
  failedSources = [],
  onSeek,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenVersionsModal,
  onOpenFullscreenLyrics,
  compact = false,
  cinemaMode = false,
  fullscreenMode = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceTriggerRef = useRef<HTMLButtonElement>(null);
  const downloadTriggerRef = useRef<HTMLButtonElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);

  const [sourceMenuAnchor, setSourceMenuAnchor] = useState<MenuAnchor | null>(null);
  const [downloadMenuAnchor, setDownloadMenuAnchor] = useState<MenuAnchor | null>(null);
  const [moreMenuAnchor, setMoreMenuAnchor] = useState<MenuAnchor | null>(null);
  const [showOffsetBar, setShowOffsetBar] = useState(false);

  const [showRomanization, setShowRomanization] = useState<boolean>(() => {
    try {
      return localStorage.getItem('echovault_romanize_v1') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    setSourceMenuAnchor(null);
    setDownloadMenuAnchor(null);
    setMoreMenuAnchor(null);
    setShowOffsetBar(false);
  }, [track.id]);

  useEffect(() => {
    if (!sourceMenuAnchor && !downloadMenuAnchor && !moreMenuAnchor) return;
    const closeAll = () => {
      setSourceMenuAnchor(null);
      setDownloadMenuAnchor(null);
      setMoreMenuAnchor(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', closeAll);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeAll);
    };
  }, [sourceMenuAnchor, downloadMenuAnchor, moreMenuAnchor]);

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

  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );

  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(() => {
    const mainMap: Record<string, LyricWord[]> = {};
    const bgMap: Record<string, LyricWord[]> = {};

    if (!structuredLyric || structuredLyric.lines.length === 0) {
      return {
        hasOtherLanguageLyrics: false,
        romanizedWordsMap: mainMap,
        bgRomanizedWordsMap: bgMap,
      };
    }

    const fullText = structuredLyric.lines
      .map((l) => (l.backgroundText ? `${l.text}\n${l.backgroundText}` : l.text))
      .join('\n');
    const isJapanese = hasJapaneseKana(fullText);
    let foundNonLatin = false;

    for (const line of structuredLyric.lines) {
      const romText =
        line.romanized ??
        (hasNonLatinScript(line.text) ? romanizeText(line.text, { isJapanese }) : undefined);
      if (romText) {
        foundNonLatin = true;
        mainMap[line.id] = alignRomanizedWords(
          romText,
          line.words,
          line.startTime >= 0 ? line.startTime : 0,
          line.endTime > line.startTime ? line.endTime : Math.max(0, line.startTime) + 3,
          Boolean(line.isBackgroundOnly)
        );
      }

      if (line.backgroundText) {
        const bgRomText =
          line.backgroundRomanized ??
          (hasNonLatinScript(line.backgroundText)
            ? romanizeText(line.backgroundText, { isJapanese })
            : undefined);
        if (bgRomText) {
          foundNonLatin = true;
          const bgStart =
            line.backgroundStartTime ??
            line.backgroundWords?.[0]?.startTime ??
            (line.startTime >= 0 ? line.startTime : 0);
          const bgEnd =
            line.backgroundEndTime ??
            line.backgroundWords?.[line.backgroundWords.length - 1]?.endTime ??
            bgStart + 2.5;
          bgMap[line.id] = alignRomanizedWords(
            bgRomText,
            line.backgroundWords,
            bgStart,
            bgEnd,
            true
          );
        }
      }
    }

    return {
      hasOtherLanguageLyrics: foundNonLatin,
      romanizedWordsMap: mainMap,
      bgRomanizedWordsMap: bgMap,
    };
  }, [structuredLyric]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onImportLyricFile(file, track.id);
    e.target.value = '';
  };

  const handleDownload = (format: LyricDownloadFormat) => {
    if (!lyric) return;
    downloadLyricsFile(lyric, track, format);
    setDownloadMenuAnchor(null);
  };

  const toggleSourceMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setDownloadMenuAnchor(null);
    setMoreMenuAnchor(null);
    setSourceMenuAnchor((prev) =>
      prev ? null : computeMenuPosition(sourceTriggerRef.current, 200, 260)
    );
  };

  const toggleDownloadMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSourceMenuAnchor(null);
    setMoreMenuAnchor(null);
    setDownloadMenuAnchor((prev) =>
      prev ? null : computeMenuPosition(downloadTriggerRef.current, 140, 180)
    );
  };

  const toggleMoreMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setSourceMenuAnchor(null);
    setDownloadMenuAnchor(null);
    setMoreMenuAnchor((prev) =>
      prev ? null : computeMenuPosition(moreTriggerRef.current, 168, 220)
    );
  };

  const isBlurredCinema = cinemaMode || fullscreenMode;
  const textPrimary = isBlurredCinema ? 'text-[#F5F3EE]' : 'text-ev-text';
  const textMuted = isBlurredCinema ? 'text-[#C8CBD4]' : 'text-ev-muted';
  const borderClass = isBlurredCinema ? 'border-white/[0.14]' : 'border-ev-border';
  const chipBg = isBlurredCinema
    ? 'border-white/15 bg-black/25 text-[#F5F3EE] hover:bg-white/[0.14]'
    : 'border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover';

  return (
    <div className={`flex min-h-0 flex-1 flex-col ${isBlurredCinema ? 'ev-cinema-surface' : ''}`}>
      <input
        ref={fileInputRef}
        type="file"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Import lyric file"
      />

      <div
        className={`relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b pb-2.5 ${borderClass}`}
      >
        <div className={`flex min-w-0 shrink items-center gap-1.5 text-xs whitespace-nowrap ${textMuted}`}>
          <span className={`font-medium ${textPrimary}`}>Lyrics</span>
          {!compact && lyric?.syncMode === 'word' && (
            <>
              <span aria-hidden="true">·</span>
              <span>Word</span>
            </>
          )}
          {!compact && lyric?.syncMode === 'line' && (
            <>
              <span aria-hidden="true">·</span>
              <span>Line</span>
            </>
          )}
        </div>

        <div className="relative flex min-w-0 flex-wrap items-center justify-end gap-1">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRomanization}
              aria-pressed={showRomanization}
              aria-label="Toggle romanization"
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${
                showRomanization
                  ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent hover:bg-ev-accent/25'
                  : chipBg
              }`}
              title="Romanize"
            >
              <Languages className="h-3.5 w-3.5" />
            </button>
          )}

          {lyric && lyric.syncMode !== 'plain' && (
            <button
              type="button"
              onClick={() => setShowOffsetBar((v) => !v)}
              aria-pressed={showOffsetBar}
              aria-label="Timing offset"
              title="Timing offset"
              className={`flex h-8 min-w-[32px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-lg border px-1.5 text-[11px] font-medium transition-colors sm:h-9 sm:min-w-[36px] sm:px-2 ${
                showOffsetBar || lyric.offsetMs !== 0
                  ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent'
                  : chipBg
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {lyric.offsetMs !== 0 && (
                <span className="font-mono-tabular">
                  {lyric.offsetMs > 0 ? `+${lyric.offsetMs}` : lyric.offsetMs}
                </span>
              )}
            </button>
          )}

          <div className="relative flex shrink-0 items-center">
            <button
              type="button"
              disabled={isFetchingOnlineLyrics}
              onClick={() => onFetchOnlineLyrics(track)}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-l-lg bg-ev-accent px-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap sm:h-9 sm:px-2.5"
              title={`Find lyrics (${getLyricsSourceLabel(defaultLyricsSource)})`}
            >
              {isFetchingOnlineLyrics ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Globe className="h-3.5 w-3.5" />
              )}
              {!compact && (
                <span className="hidden sm:inline">
                  {isFetchingOnlineLyrics ? 'Finding…' : 'Find'}
                </span>
              )}
            </button>
            <button
              ref={sourceTriggerRef}
              type="button"
              disabled={isFetchingOnlineLyrics}
              onClick={toggleSourceMenu}
              aria-label="Lyrics source"
              aria-expanded={Boolean(sourceMenuAnchor)}
              aria-haspopup="menu"
              title="Sources"
              className="flex h-8 w-6 cursor-pointer items-center justify-center rounded-r-lg border-l border-black/15 bg-ev-accent text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:w-7"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${sourceMenuAnchor ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {!compact && onOpenVersionsModal && (
            <button
              type="button"
              onClick={onOpenVersionsModal}
              className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${chipBg}`}
              aria-label="Browse all lyric versions"
              title="Browse & download all lyric versions"
            >
              <Layers className="h-3.5 w-3.5 text-ev-accent" />
              <span className="hidden sm:inline">Versions</span>
            </button>
          )}

          {!compact && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                aria-label="Import lyrics"
                title="Import"
              >
                <Upload className="h-3.5 w-3.5 text-ev-accent" />
              </button>

              <button
                type="button"
                onClick={onOpenSyncEditor}
                className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                aria-label="Edit lyrics"
                title="Edit"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-ev-accent" />
              </button>

              {lyric && (
                <>
                  <button
                    ref={downloadTriggerRef}
                    type="button"
                    onClick={toggleDownloadMenu}
                    className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${chipBg}`}
                    aria-label="Download lyrics"
                    aria-expanded={Boolean(downloadMenuAnchor)}
                    aria-haspopup="menu"
                    title="Download"
                  >
                    <Download className="h-3.5 w-3.5 text-ev-accent" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveLyrics(track.id)}
                    className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors hover:border-red-400/35 hover:bg-red-500/12 hover:text-red-400 ${chipBg}`}
                    aria-label="Remove lyrics"
                    title="Remove"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </>
          )}

          {onOpenFullscreenLyrics && !fullscreenMode && (
            <button
              type="button"
              onClick={onOpenFullscreenLyrics}
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${chipBg}`}
              aria-label="Fullscreen lyrics"
              title="Fullscreen"
            >
              <Maximize2 className="h-3.5 w-3.5 text-ev-accent" />
            </button>
          )}

          {compact && (
            <button
              ref={moreTriggerRef}
              type="button"
              onClick={toggleMoreMenu}
              aria-label="More lyric actions"
              aria-expanded={Boolean(moreMenuAnchor)}
              aria-haspopup="menu"
              title="More"
              className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors sm:h-9 sm:w-9 ${chipBg}`}
            >
              <MoreHorizontal className="h-3.5 w-3.5 text-ev-accent" />
            </button>
          )}
        </div>
      </div>

      {lyric && lyric.syncMode !== 'plain' && showOffsetBar && (
        <div
          className={`mt-2 flex shrink-0 items-center justify-between gap-3 rounded-xl border px-3 py-1.5 ${
            cinemaMode ? 'border-white/[0.08] bg-black/25' : 'border-ev-border bg-ev-elevated/60'
          }`}
        >
          <span className={`text-xs ${textMuted}`}>Offset</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs - 200)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                cinemaMode
                  ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]'
                  : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="-200 ms"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className={`font-mono-tabular min-w-[66px] text-center text-xs font-medium ${textPrimary}`}>
              {lyric.offsetMs > 0 ? `+${lyric.offsetMs}` : lyric.offsetMs} ms
            </span>
            <button
              type="button"
              onClick={() => onUpdateOffset(track.id, lyric.offsetMs + 200)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                cinemaMode
                  ? 'bg-white/[0.08] text-[#F2EFEA] hover:bg-white/[0.16]'
                  : 'bg-ev-hover text-ev-text hover:opacity-80'
              }`}
              aria-label="+200 ms"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {lyric.offsetMs !== 0 && (
              <button
                type="button"
                onClick={() => onUpdateOffset(track.id, 0)}
                className={`ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${textMuted} hover:bg-ev-hover`}
                aria-label="Reset offset"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {isFetchingOnlineLyrics && (
        <div className="mt-2.5 flex shrink-0 items-center gap-2 rounded-xl border border-ev-accent/35 bg-ev-accent/10 px-3 py-2 text-xs font-medium text-ev-accent">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>{fetchingSourceLabel ? `${fetchingSourceLabel}…` : 'Searching…'}</span>
        </div>
      )}

      {!structuredLyric || structuredLyric.lines.length === 0 ? (
        <div className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-2 py-5">
          <div className="mx-auto flex min-h-full max-w-xs flex-col items-center justify-center text-center">
            <div
              className={`mb-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${borderClass} ${
                cinemaMode ? 'bg-white/[0.05]' : 'bg-ev-elevated'
              }`}
            >
              <FileText className="h-5 w-5 text-ev-accent" />
            </div>
            <h4 className={`font-display text-base font-semibold ${textPrimary}`}>
              No lyrics
            </h4>
            {failedSources.length > 0 && (
              <p className={`mt-1 text-xs ${textMuted}`}>
                No match on {failedSources.map(getLyricsSourceLabel).join(', ')}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={isFetchingOnlineLyrics}
                onClick={() => onFetchOnlineLyrics(track)}
                className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-4 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                {isFetchingOnlineLyrics ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Globe className="h-4 w-4" />
                )}
                {isFetchingOnlineLyrics ? 'Finding…' : 'Find Lyrics'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`min-h-[42px] cursor-pointer rounded-xl border px-3.5 text-sm font-medium transition-colors whitespace-nowrap ${chipBg}`}
              >
                Import
              </button>
              {onOpenVersionsModal && (
                <button
                  type="button"
                  onClick={onOpenVersionsModal}
                  className={`flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-sm font-medium transition-colors whitespace-nowrap ${chipBg}`}
                >
                  <Layers className="h-4 w-4 text-ev-accent" />
                  Versions
                </button>
              )}
            </div>

            <div className="mt-5 grid w-full grid-cols-2 gap-1.5 pb-4">
              {LYRICS_SOURCES.map((src) => {
                const isDefault = src.id === defaultLyricsSource;
                return (
                  <button
                    key={src.id}
                    type="button"
                    disabled={isFetchingOnlineLyrics}
                    onClick={() =>
                      onFetchOnlineLyrics(track, {
                        preferredSource: src.id,
                        sourceOnly: true,
                      })
                    }
                    className={`flex min-h-[40px] cursor-pointer items-center justify-center rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      isDefault
                        ? 'border-ev-accent/45 bg-ev-accent/12 text-ev-accent hover:bg-ev-accent/18'
                        : `${chipBg} ${textPrimary}`
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <SyncedLyricsList
          trackId={track.id}
          lyric={structuredLyric}
          audioRef={audioRef}
          isPlaying={isPlaying}
          showRomanization={showRomanization}
          romanizedWordsMap={romanizedWordsMap}
          bgRomanizedWordsMap={bgRomanizedWordsMap}
          onSeek={onSeek}
          compact={compact}
          cinemaMode={isBlurredCinema}
          fullscreenMode={fullscreenMode}
          textPrimary={textPrimary}
          textMuted={textMuted}
        />
      )}

      <LyricsMenus
        track={track}
        lyric={lyric}
        defaultLyricsSource={defaultLyricsSource}
        sourceMenuAnchor={sourceMenuAnchor}
        downloadMenuAnchor={downloadMenuAnchor}
        moreMenuAnchor={moreMenuAnchor}
        onCloseSource={() => setSourceMenuAnchor(null)}
        onCloseDownload={() => setDownloadMenuAnchor(null)}
        onCloseMore={() => setMoreMenuAnchor(null)}
        onFetchOnlineLyrics={onFetchOnlineLyrics}
        onDownload={handleDownload}
        onOpenImport={() => fileInputRef.current?.click()}
        onOpenSyncEditor={onOpenSyncEditor}
        onOpenVersionsModal={onOpenVersionsModal}
        onRemoveLyrics={onRemoveLyrics}
      />
    </div>
  );
});
