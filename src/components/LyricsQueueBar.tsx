import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  WifiOff,
  X,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { TrackRecord } from '../types/music';
import { useLyricsQueueStore } from '../utils/backgroundStore';

export type LyricsSyncStatus = 'pending' | 'syncing' | 'saved' | 'not_found' | 'skipped';

interface LyricsQueueBarProps {
  tracks: TrackRecord[];
  hasLyricsMap: Record<string, boolean>;
  skippedLyricsSyncIds?: string[];
  isOnline: boolean;
  wordUpgradeCandidateCount?: number;
  isUpgradingWordSync?: boolean;
  onTogglePause: () => void;
  onRetryMissing: () => void;
  onUpgradeToWordSync?: () => void;
}

export const LyricsQueueBar: React.FC<LyricsQueueBarProps> = React.memo(({
  tracks,
  hasLyricsMap,
  skippedLyricsSyncIds = [],
  isOnline,
  wordUpgradeCandidateCount = 0,
  isUpgradingWordSync = false,
  onTogglePause,
  onRetryMissing,
  onUpgradeToWordSync,
}) => {
  const {
    statusMap,
    activeTrackId: currentTrackId,
    activeTrackIds,
    rateLimitedUntil,
    isSyncing,
    isPaused,
  } = useLyricsQueueStore();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({
    top: 64,
    right: 16,
  });

  const updateMenuPosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = window.innerWidth;
    const panelWidth = vw >= 640 ? 384 : 320;
    const rightFromEdge = Math.max(12, vw - rect.right);
    const clampedRight = Math.min(rightFromEdge, Math.max(12, vw - panelWidth - 12));
    setMenuPos({
      top: Math.min(window.innerHeight - 120, Math.round(rect.bottom + 8)),
      right: Math.round(clampedRight),
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, updateMenuPosition]);

  const libraryTracks = useMemo(
    () => tracks.filter((t) => !t.isSample),
    [tracks]
  );

  const skippedSet = useMemo(() => new Set(skippedLyricsSyncIds), [skippedLyricsSyncIds]);

  const summary = useMemo(() => {
    let savedCount = 0;
    let notFoundCount = 0;
    let skippedCount = 0;
    let remainingCount = 0;

    for (const track of libraryTracks) {
      if (hasLyricsMap[track.id]) {
        savedCount++;
      } else if (skippedSet.has(track.id) || statusMap[track.id] === 'skipped') {
        skippedCount++;
      } else if (statusMap[track.id] === 'not_found') {
        notFoundCount++;
      } else {
        remainingCount++;
      }
    }

    const totalCount = libraryTracks.length;
    const processedCount = savedCount + notFoundCount + skippedCount;
    const progressPct =
      totalCount > 0 ? Math.round((processedCount / totalCount) * 100) : 0;

    return {
      totalCount,
      savedCount,
      notFoundCount,
      skippedCount,
      remainingCount,
      processedCount,
      progressPct,
    };
  }, [libraryTracks, hasLyricsMap, statusMap, skippedSet]);

  const activeIdSet = useMemo(() => {
    const ids = new Set<string>(activeTrackIds);
    if (currentTrackId) ids.add(currentTrackId);
    return ids;
  }, [activeTrackIds, currentTrackId]);

  const activeTracksList = useMemo(
    () => libraryTracks.filter((t) => activeIdSet.has(t.id)),
    [activeIdSet, libraryTracks]
  );

  const isCoolingDown = Boolean(rateLimitedUntil && rateLimitedUntil > Date.now());

  const queuePreview = useMemo(() => {
    const rank: Record<LyricsSyncStatus, number> = {
      syncing: 0,
      pending: 1,
      not_found: 2,
      skipped: 3,
      saved: 4,
    };

    return [...libraryTracks]
      .map((track) => {
        const status: LyricsSyncStatus = activeIdSet.has(track.id)
          ? 'syncing'
          : hasLyricsMap[track.id]
          ? 'saved'
          : skippedSet.has(track.id)
          ? 'skipped'
          : statusMap[track.id] || 'pending';
        return { track, status };
      })
      .sort((a, b) => rank[a.status] - rank[b.status])
      .slice(0, 60);
  }, [libraryTracks, activeIdSet, hasLyricsMap, statusMap, skippedSet]);

  if (summary.totalCount === 0) return null;

  const isAllSaved = summary.savedCount === summary.totalCount;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!isOpen) updateMenuPosition();
          setIsOpen((v) => !v);
        }}
        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
          isSyncing && !isPaused
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
            : isAllSaved
            ? 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]'
            : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
        }`}
        title="View offline lyrics sync queue"
      >
        {!isOnline ? (
          <WifiOff className="h-3.5 w-3.5 text-amber-400" />
        ) : isSyncing && !isPaused ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
        ) : isPaused && summary.remainingCount > 0 ? (
          <Pause className="h-3.5 w-3.5 text-amber-300" />
        ) : isAllSaved ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 text-amber-300" />
        )}
        <span className="tabular-nums">
          Lyrics {summary.savedCount}/{summary.totalCount}
        </span>
        {summary.remainingCount > 0 && isSyncing && !isPaused && (
          <span className="hidden sm:inline text-[11px] text-emerald-300/80">
            ({summary.remainingCount} left)
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-70 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[9990]"
              onClick={() => setIsOpen(false)}
            />
            <div
              style={{ top: menuPos.top, right: menuPos.right }}
              className="fixed z-[9991] w-80 sm:w-96 max-w-[calc(100vw-24px)] rounded-2xl border border-white/10 bg-[#141418]/95 p-4 text-zinc-100 shadow-2xl backdrop-blur-xl"
            >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Lyrics Sync Queue
                </h3>
                <p className="text-[11px] text-zinc-400">
                  {!isOnline
                    ? 'Offline — sync resumes when reconnected'
                    : isPaused
                    ? 'Paused by user'
                    : isCoolingDown
                    ? 'Waiting briefly to stay within API limits...'
                    : isSyncing
                    ? activeTracksList.length > 1
                      ? `Syncing ${activeTracksList.length} songs simultaneously...`
                      : 'Syncing lyrics offline for all tracks...'
                    : summary.remainingCount === 0
                    ? 'All tracks checked and cached offline'
                    : 'Waiting to sync remaining tracks'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                aria-label="Close lyrics queue"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Progress bar */}
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                <span>
                  {summary.savedCount} saved · {summary.processedCount}/
                  {summary.totalCount} checked
                </span>
                <span>{summary.progressPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                  style={{ width: `${summary.progressPct}%` }}
                />
              </div>
            </div>

            {/* Stats grid */}
            <div className="mt-3 grid grid-cols-4 gap-2 text-center">
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-2 py-1.5">
                <div className="text-sm font-semibold text-emerald-300 tabular-nums">
                  {summary.savedCount}
                </div>
                <div className="text-[10px] text-zinc-400">Saved</div>
              </div>
              <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 px-2 py-1.5">
                <div className="text-sm font-semibold text-sky-300 tabular-nums">
                  {summary.remainingCount}
                </div>
                <div className="text-[10px] text-zinc-400">Remaining</div>
              </div>
              <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-2 py-1.5">
                <div className="text-sm font-semibold text-amber-300 tabular-nums">
                  {summary.notFoundCount}
                </div>
                <div className="text-[10px] text-zinc-400">Not Found</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2 py-1.5">
                <div className="text-sm font-semibold text-white tabular-nums">
                  {summary.totalCount}
                </div>
                <div className="text-[10px] text-zinc-400">Total</div>
              </div>
            </div>

            {/* Currently syncing highlight */}
            {activeTracksList.length > 0 && (
              <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-white">
                    {activeTracksList.length === 1
                      ? activeTracksList[0].title
                      : `${activeTracksList.length} songs in parallel`}
                  </div>
                  <div className="truncate text-[11px] text-emerald-200/75">
                    {activeTracksList.length === 1
                      ? activeTracksList[0].artist
                      : activeTracksList.map((t) => t.title).join(', ')}
                  </div>
                </div>
                <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-emerald-300">
                  Syncing
                </span>
              </div>
            )}

            {/* Controls */}
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={onTogglePause}
                disabled={!isOnline && !isPaused}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-40"
              >
                {isPaused ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-emerald-400" />
                    Resume Sync
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-amber-300" />
                    Pause Sync
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onRetryMissing}
                disabled={
                  !isOnline ||
                  (summary.notFoundCount === 0 && summary.remainingCount === 0)
                }
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Missing
              </button>
            </div>
            {onUpgradeToWordSync && wordUpgradeCandidateCount > 0 && (
              <button
                type="button"
                onClick={onUpgradeToWordSync}
                disabled={!isOnline || isUpgradingWordSync}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-ev-accent/35 bg-ev-accent/15 px-3 py-2 text-xs font-medium text-ev-accent transition hover:bg-ev-accent/25 disabled:opacity-40"
              >
                {isUpgradingWordSync ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {isUpgradingWordSync
                  ? 'Upgrading to Word-Synced...'
                  : `Upgrade to Word (${wordUpgradeCandidateCount})`}
              </button>
            )}

            {/* Queue list */}
            <div className="mt-3 max-h-56 space-y-1 overflow-y-auto pr-1">
              {queuePreview.map(({ track, status }) => (
                <div
                  key={track.id}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-white/[0.04]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-zinc-200">
                      {track.title}
                    </div>
                    <div className="truncate text-[10px] text-zinc-500">
                      {track.artist}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {status === 'syncing' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Syncing
                      </span>
                    )}
                    {status === 'pending' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-sky-300">
                        <Clock className="h-3 w-3" />
                        Queued
                      </span>
                    )}
                    {status === 'saved' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        Saved
                      </span>
                    )}
                    {status === 'not_found' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                        <AlertCircle className="h-3 w-3" />
                        Not found
                      </span>
                    )}
                    {status === 'skipped' && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
                        Skipped
                      </span>
                    )}
                  </div>
                </div>
              ))}
              {libraryTracks.length > queuePreview.length && (
                <div className="pt-1 text-center text-[10px] text-zinc-500">
                  Showing first {queuePreview.length} of {libraryTracks.length}{' '}
                  tracks
                </div>
              )}
            </div>
          </div>
          </>,
          document.body
        )}
    </div>
  );
});
