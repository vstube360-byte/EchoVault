import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { ArtworkTile } from './ArtworkTile';
import {
  candidateToLyricRecord,
  downloadAllCandidatesZip,
  downloadCandidateFile,
  fetchLyricsCandidatesForTrack,
  getBlockWordLyrics,
  LYRICS_SOURCES,
  LyricsCandidate,
} from '../utils/onlineLyrics';
import { pickBestLyricCandidateWithGemini } from '../utils/geminiClient';

interface LyricsVersionsModalProps {
  track: TrackRecord;
  currentLyric?: LyricRecord;
  onApplyLyric: (lyric: LyricRecord, metaLabel?: string) => Promise<void>;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
  onClose: () => void;
}

type SourceFilter = 'all' | LyricsSourceId;

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '--:--';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatDurationDelta(candidateDur?: number, trackDur?: number): string | null {
  if (!candidateDur || !trackDur || candidateDur <= 0 || trackDur <= 0) return null;
  const diff = Math.round(candidateDur - trackDur);
  if (Math.abs(diff) <= 1) return 'exact';
  return diff > 0 ? `+${diff}s` : `${diff}s`;
}

function extractReadableFullText(candidate: LyricsCandidate): string {
  if (candidate.plainLyrics?.trim()) {
    return candidate.plainLyrics.trim();
  }
  const synced = candidate.syncedLyrics || '';
  if (synced.trim()) {
    return synced
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '')
          .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
          .trim()
      )
      .filter(Boolean)
      .join('\n');
  }
  const word = candidate.wordSyncedLyrics || '';
  if (word.trim()) {
    return word
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/^\[\d+,\d+\]/, '')
          .replace(/\(\d+,\d+,\d+\)/g, '')
          .trim()
      )
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function getSyncBadgeMeta(mode: 'word' | 'line' | 'plain'): {
  label: string;
  className: string;
} {
  if (mode === 'word') {
    return {
      label: 'Word',
      className: 'bg-ev-accent/20 text-ev-accent border border-ev-accent/35',
    };
  }
  if (mode === 'line') {
    return {
      label: 'Line',
      className: 'bg-sky-500/15 text-sky-300 border border-sky-400/30',
    };
  }
  return {
    label: 'Plain',
    className: 'bg-white/8 text-ev-muted border border-ev-border',
  };
}

export const LyricsVersionsModal: React.FC<LyricsVersionsModalProps> = ({
  track,
  currentLyric,
  onApplyLyric,
  onNotify,
  onClose,
}) => {
  const [searchTitle, setSearchTitle] = useState(track.title);
  const [searchArtist, setSearchArtist] = useState(
    /^unknown(\s+artist)?$/i.test(track.artist.trim()) ? '' : track.artist
  );
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [sourceCounts, setSourceCounts] = useState<Record<LyricsSourceId, number>>({
    lrclib: 0,
    netease: 0,
    kugou: 0,
    lyricsovh: 0,
  });
  const [activeFilter, setActiveFilter] = useState<SourceFilter>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usedFallback, setUsedFallback] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [rateLimitedSources, setRateLimitedSources] = useState<LyricsSourceId[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [isPickingBest, setIsPickingBest] = useState(false);
  const [bestPick, setBestPick] = useState<{
    id: string;
    reason: string;
    usedGemini: boolean;
  } | null>(null);
  const reqSeqRef = useRef(0);
  const trackRef = useRef(track);
  trackRef.current = track;
  const lastTrackIdRef = useRef<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const runSearch = useCallback(
    async (
      customTitle?: string,
      customArtist?: string,
      forceRefresh = false,
      resetFilter = false
    ) => {
      const currentTrack = trackRef.current;
      const seq = ++reqSeqRef.current;
      setIsLoading(true);
      setError(null);
      setExpandedId(null);
      setBestPick(null);

      try {
        const res = await fetchLyricsCandidatesForTrack(currentTrack, {
          customTitle: customTitle ?? currentTrack.title,
          customArtist:
            customArtist ??
            (/^unknown(\s+artist)?$/i.test(currentTrack.artist.trim()) ? '' : currentTrack.artist),
          forceRefresh,
        });
        if (seq !== reqSeqRef.current) return;
        setCandidates(res.candidates);
        setSourceCounts(res.sourceCounts);
        setUsedFallback(Boolean(res.usedFallback));
        setFromCache(Boolean(res.fromCache));
        setCachedAt(res.cachedAt ?? null);
        setRateLimitedSources(res.rateLimitedSources ?? []);
        if (resetFilter) {
          setActiveFilter('all');
        }
      } catch {
        if (seq !== reqSeqRef.current) return;
        setError('Could not load lyric versions. Check your connection and try again.');
        setCandidates([]);
        setRateLimitedSources([]);
      } finally {
        if (seq === reqSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const t = trackRef.current;
    const isNewTrack = lastTrackIdRef.current !== track.id;
    lastTrackIdRef.current = track.id;
    if (isNewTrack) {
      setSearchTitle(t.title);
      setSearchArtist(/^unknown(\s+artist)?$/i.test(t.artist.trim()) ? '' : t.artist);
    }
    void runSearch(
      t.title,
      /^unknown(\s+artist)?$/i.test(t.artist.trim()) ? '' : t.artist,
      false,
      isNewTrack
    );
  }, [track.id, runSearch]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchTitle.trim()) return;
    void runSearch(searchTitle.trim(), searchArtist.trim());
  };

  const filteredCandidates = useMemo(() => {
    if (activeFilter === 'all') return candidates;
    return candidates.filter((c) => c.sourceId === activeFilter);
  }, [candidates, activeFilter]);

  const handleUseCandidate = async (candidate: LyricsCandidate) => {
    setApplyingId(candidate.id);
    try {
      const blockWord = getBlockWordLyrics();
      const lyricRecord = await candidateToLyricRecord(candidate, track, !blockWord);
      const effectiveMode = blockWord && candidate.syncMode === 'word' ? 'line' : candidate.syncMode;
      const syncLabel =
        effectiveMode === 'word'
          ? 'word-synced'
          : effectiveMode === 'line'
            ? 'line-synced'
            : 'plain';
      await onApplyLyric(lyricRecord, `${candidate.sourceName} · ${syncLabel}`);
      onClose();
    } catch {
      setError('Failed to apply this lyric version. Please try another one.');
      setApplyingId(null);
    }
  };

  const handleDownloadOne = (candidate: LyricsCandidate) => {
    try {
      const filename = downloadCandidateFile(candidate, track);
      setDownloadedId(candidate.id);
      setTimeout(() => {
        setDownloadedId((prev) => (prev === candidate.id ? null : prev));
      }, 1600);
      onNotify?.(`Downloaded ${filename}`, 'success');
    } catch {
      onNotify?.('Could not download lyric file.', 'error');
    }
  };

  const handleDownloadAll = async () => {
    const targetList = filteredCandidates.length > 0 ? filteredCandidates : candidates;
    if (targetList.length === 0 || isZipping) return;
    setIsZipping(true);
    try {
      const { filename, count } = await downloadAllCandidatesZip(targetList, track);
      onNotify?.(`Downloaded ${count} lyric versions (${filename})`, 'success');
    } catch {
      onNotify?.('Failed to create ZIP archive.', 'error');
    } finally {
      setIsZipping(false);
    }
  };

  const handleAiPickBest = async () => {
    if (candidates.length === 0 || isPickingBest) return;
    setIsPickingBest(true);
    try {
      const blockWord = getBlockWordLyrics();
      const picked = await pickBestLyricCandidateWithGemini(track, candidates, {
        blockWordLyrics: blockWord,
      });
      if (!picked) return;
      setBestPick({
        id: picked.candidate.id,
        reason: picked.reason,
        usedGemini: picked.usedGemini,
      });
      setActiveFilter('all');
      onNotify?.(
        `${picked.usedGemini ? 'Gemini picked' : 'Best match'}: ${picked.candidate.sourceName} (${picked.candidate.syncMode}) — ${picked.reason}`,
        'success'
      );
      await handleUseCandidate(picked.candidate);
    } catch {
      onNotify?.('Could not run AI lyric selection.', 'error');
    } finally {
      setIsPickingBest(false);
    }
  };

  const isCandidateActive = (candidate: LyricsCandidate): boolean => {
    if (!currentLyric) return false;
    if (currentLyric.sourceId !== candidate.sourceId) return false;
    const curMode = currentLyric.syncMode ?? 'plain';
    if (curMode !== candidate.syncMode) return false;
    if (
      candidate.duration &&
      candidate.duration > 0 &&
      track.duration > 0 &&
      Math.abs(candidate.duration - track.duration) > 2
    ) {
      return false;
    }
    const normalizeLine = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const curLines = currentLyric.lines.map((l) => normalizeLine(l.text)).filter(Boolean);
    const candPreview = candidate.previewLines.map((l) => normalizeLine(l)).filter(Boolean);
    if (curLines.length === 0 || candPreview.length === 0) return false;
    const checkCount = Math.min(3, curLines.length, candPreview.length);
    for (let i = 0; i < checkCount; i++) {
      if (curLines[i] !== candPreview[i]) return false;
    }
    return true;
  };

  const downloadCount = filteredCandidates.length;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="lyrics-versions-heading"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ev-border bg-ev-elevated shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-ev-border px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <ArtworkTile
              src={track.artworkUrl}
              alt={`${track.title} cover art`}
              dominantColor={track.dominantColor}
              iconSize="sm"
              className="h-11 w-11 shrink-0 rounded-xl shadow-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 shrink-0 text-ev-accent" />
                <h2
                  id="lyrics-versions-heading"
                  className="truncate font-display text-base font-bold tracking-tight text-ev-text sm:text-lg"
                >
                  Lyric Versions
                </h2>
              </div>
              <p className="truncate text-xs text-ev-muted">
                {track.title} · {track.artist} · {formatDuration(track.duration)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {candidates.length >= 2 && !isLoading && (
              <button
                type="button"
                onClick={() => void handleAiPickBest()}
                disabled={isPickingBest || Boolean(applyingId)}
                className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-3.5 py-1.5 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
                title="Use Gemini to match title, artist, album, duration, year & genre and auto-apply the best word-synced version"
              >
                {isPickingBest ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>{isPickingBest ? 'Picking…' : 'AI Pick Best'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadAll}
              disabled={isLoading || isZipping || downloadCount === 0}
              className={`flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm ${
                candidates.length >= 2 && !isLoading
                  ? 'border border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover'
                  : 'bg-ev-accent text-ev-on-accent hover:opacity-90'
              }`}
              title="Download all shown lyric versions as a ZIP archive"
            >
              {isZipping ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              <span>
                {isZipping
                  ? 'Zipping…'
                  : `Download All${downloadCount > 0 ? ` (${downloadCount})` : ''}`}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close lyric versions dialog"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search Controls + Source Filter Tabs */}
        <div className="shrink-0 space-y-3 border-b border-ev-border bg-ev-surface/50 px-4 py-3 sm:px-6">
          <form onSubmit={handleSearchSubmit} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={searchTitle}
              onChange={(e) => setSearchTitle(e.target.value)}
              placeholder="Song title"
              aria-label="Search song title"
              className="min-w-0 flex-1 rounded-xl border border-ev-border bg-ev-surface px-3 py-2 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
            />
            <input
              type="text"
              value={searchArtist}
              onChange={(e) => setSearchArtist(e.target.value)}
              placeholder="Artist (optional)"
              aria-label="Search artist name"
              className="min-w-0 flex-1 rounded-xl border border-ev-border bg-ev-surface px-3 py-2 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25 sm:max-w-[210px]"
            />
            <button
              type="submit"
              disabled={isLoading || !searchTitle.trim()}
              className="flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2 text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>Search</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                activeFilter === 'all'
                  ? 'bg-ev-accent/20 text-ev-accent ring-1 ring-ev-accent/40'
                  : 'bg-white/5 text-ev-muted hover:bg-white/10 hover:text-ev-text'
              }`}
            >
              All ({candidates.length})
            </button>
            {LYRICS_SOURCES.map((src) => {
              const count = sourceCounts[src.id] ?? 0;
              const isSelected = activeFilter === src.id;
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setActiveFilter(src.id)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'bg-ev-accent/20 text-ev-accent ring-1 ring-ev-accent/40'
                      : count > 0
                        ? 'bg-white/5 text-ev-text/85 hover:bg-white/10 hover:text-ev-text'
                        : 'bg-white/[0.03] text-ev-muted/60 hover:bg-white/5 hover:text-ev-muted'
                  }`}
                >
                  {src.label} ({count})
                </button>
              );
            })}
            {!isLoading && (
              <div className="ml-auto flex items-center gap-2 text-[11px]">
                {fromCache && (
                  <span
                    className="text-ev-muted"
                    title={
                      cachedAt
                        ? `Cached offline on ${new Date(cachedAt).toLocaleDateString()}`
                        : 'Loaded from offline cache'
                    }
                  >
                    Offline cache
                  </span>
                )}
                {usedFallback && !fromCache && (
                  <span className="text-amber-300/85">Direct browser sources used</span>
                )}
                <button
                  type="button"
                  onClick={() => void runSearch(searchTitle.trim() || track.title, searchArtist.trim(), true)}
                  className="flex cursor-pointer items-center gap-1 rounded-md border border-ev-border bg-ev-elevated px-2 py-0.5 text-[11px] font-medium text-ev-text transition-colors hover:bg-ev-hover"
                  title="Fetch fresh versions from online sources"
                >
                  <RefreshCw className="h-3 w-3 text-ev-accent" />
                  Refresh
                </button>
              </div>
            )}
          </div>
          {!isLoading && rateLimitedSources.length > 0 && (
            <p className="text-[11px] text-amber-300/90" role="status">
              Some sources were temporarily rate-limited (
              {rateLimitedSources
                .map((id) => LYRICS_SOURCES.find((s) => s.id === id)?.label ?? id)
                .join(', ')}
              ). Wait a moment and tap Refresh to retry.
            </p>
          )}
        </div>

        {/* Results List */}
        <div className="ev-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-4 sm:px-6">
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-xs text-red-200"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void runSearch(searchTitle, searchArtist)}
                className="flex cursor-pointer items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 font-medium text-white hover:bg-white/15"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="space-y-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="animate-pulse rounded-xl border border-ev-border bg-ev-surface/70 p-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-2">
                      <div className="h-4 w-44 rounded bg-white/10" />
                      <div className="h-3 w-64 rounded bg-white/5" />
                    </div>
                    <div className="h-8 w-24 rounded-lg bg-white/10" />
                  </div>
                  <div className="mt-3 space-y-1.5">
                    <div className="h-2.5 w-3/4 rounded bg-white/5" />
                    <div className="h-2.5 w-2/3 rounded bg-white/5" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredCandidates.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-ev-border px-6 py-12 text-center">
              <Layers className="mb-3 h-8 w-8 text-ev-muted/60" />
              <p className="text-sm font-medium text-ev-text">
                {candidates.length === 0
                  ? 'No lyric versions found across sources'
                  : 'No results from this source'}
              </p>
              <p className="mt-1 max-w-sm text-xs text-ev-muted">
                {candidates.length === 0
                  ? 'Try shortening the title, removing remix tags, or entering just the main artist.'
                  : 'Switch to All to compare versions from the other lyric sources.'}
              </p>
              {candidates.length === 0 ? (
                <button
                  type="button"
                  onClick={() => void runSearch(searchTitle, searchArtist)}
                  className="mt-4 flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-surface px-4 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Search Again
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveFilter('all')}
                  className="mt-4 cursor-pointer rounded-xl border border-ev-border bg-ev-surface px-4 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover"
                >
                  Show All Versions
                </button>
              )}
            </div>
          ) : (
            filteredCandidates.map((candidate) => {
              const badge = getSyncBadgeMeta(candidate.syncMode);
              const delta = formatDurationDelta(candidate.duration, track.duration);
              const isExpanded = expandedId === candidate.id;
              const isApplying = applyingId === candidate.id;
              const isActive = isCandidateActive(candidate);
              const isBestPick = bestPick?.id === candidate.id;
              const isDownloaded = downloadedId === candidate.id;
              const fullText = isExpanded ? extractReadableFullText(candidate) : '';

              return (
                <div
                  key={candidate.id}
                  className={`rounded-xl border transition-colors ${
                    isActive || isBestPick
                      ? 'border-ev-accent/55 bg-ev-accent/[0.06]'
                      : 'border-ev-border bg-ev-surface/75 hover:border-white/20'
                  } p-3.5 sm:p-4`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-ev-text">
                          {candidate.sourceName}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {isBestPick && (
                          <span
                            className="flex items-center gap-1 rounded-md border border-ev-accent/40 bg-ev-accent/20 px-2 py-0.5 text-[11px] font-semibold text-ev-accent"
                            title={bestPick.reason}
                          >
                            <Sparkles className="h-3 w-3" />
                            {bestPick.usedGemini ? 'Gemini Pick' : 'Best Pick'}
                          </span>
                        )}
                        {isActive && (
                          <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-400/30">
                            <Check className="h-3 w-3" />
                            Active
                          </span>
                        )}
                        {candidate.duration ? (
                          <span className="text-[11px] text-ev-muted tabular-nums">
                            {formatDuration(candidate.duration)}
                            {delta ? (
                              <span
                                className={
                                  delta === 'exact'
                                    ? 'ml-1 text-emerald-300'
                                    : 'ml-1 text-ev-muted/80'
                                }
                              >
                                ({delta})
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </div>

                      <h3 className="mt-1.5 truncate text-sm font-semibold text-ev-text">
                        {candidate.title}
                      </h3>
                      <p className="truncate text-xs text-ev-muted">
                        {candidate.artist}
                        {candidate.album ? ` · ${candidate.album}` : ''}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDownloadOne(candidate)}
                        className="flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg border border-ev-border bg-ev-elevated px-2.5 py-1.5 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                        title="Download this lyric file"
                      >
                        {isDownloaded ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {isDownloaded ? 'Saved' : 'Download'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleUseCandidate(candidate)}
                        disabled={Boolean(applyingId)}
                        className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55 ${
                          isActive
                            ? 'border border-ev-accent/40 bg-ev-accent/15 text-ev-accent'
                            : 'bg-ev-accent text-ev-on-accent'
                        }`}
                      >
                        {isApplying ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isActive ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>{isApplying ? 'Applying…' : isActive ? 'Re-apply' : 'Use This'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Preview */}
                  {(candidate.previewLines.length > 0 || isExpanded) && (
                    <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2">
                      {isExpanded ? (
                        <pre className="ev-scroll max-h-56 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-ev-text/90">
                          {fullText || 'No lyric text available.'}
                        </pre>
                      ) : (
                        <div className="space-y-0.5 text-xs leading-relaxed text-ev-text/75">
                          {candidate.previewLines.map((line, i) => (
                            <p key={i} className="truncate">
                              {line}
                            </p>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : candidate.id)}
                        className="mt-1.5 flex cursor-pointer items-center gap-1 text-[11px] font-medium text-ev-accent hover:underline"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3 w-3" />
                            Hide full lyrics
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3 w-3" />
                            Show full lyrics
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
