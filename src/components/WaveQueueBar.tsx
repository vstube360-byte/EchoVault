import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Waves,
  X,
} from 'lucide-react';
import { TrackRecord } from '../types/music';

export type WavePreloadStatus = 'pending' | 'preloading' | 'ready' | 'failed';

interface WaveQueueBarProps {
  tracks: TrackRecord[];
  statusMap: Record<string, WavePreloadStatus>;
  readyTrackIds: Record<string, boolean>;
  currentTrackId: string | null;
  isPreloading: boolean;
  isPaused: boolean;
  onTogglePause: () => void;
  onRetryAll: () => void;
}

export const WaveQueueBar: React.FC<WaveQueueBarProps> = ({
  tracks,
  statusMap,
  readyTrackIds,
  currentTrackId,
  isPreloading,
  isPaused,
  onTogglePause,
  onRetryAll,
}) => {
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

  const libraryTracks = useMemo(() => tracks.filter((t) => !t.isSample), [tracks]);

  const summary = useMemo(() => {
    let readyCount = 0;
    let failedCount = 0;
    let remainingCount = 0;

    for (const track of libraryTracks) {
      if (readyTrackIds[track.id]) {
        readyCount++;
      } else if (statusMap[track.id] === 'failed') {
        failedCount++;
      } else {
        remainingCount++;
      }
    }

    const totalCount = libraryTracks.length;
    const processedCount = readyCount + failedCount;
    const progressPct =
      totalCount > 0 ? Math.round((processedCount / totalCount) * 100) : 0;

    return {
      totalCount,
      readyCount,
      failedCount,
      remainingCount,
      processedCount,
      progressPct,
    };
  }, [libraryTracks, readyTrackIds, statusMap]);

  const currentTrack = useMemo(
    () =>
      currentTrackId
        ? libraryTracks.find((t) => t.id === currentTrackId) ?? null
        : null,
    [currentTrackId, libraryTracks]
  );

  const queuePreview = useMemo(() => {
    const rank: Record<WavePreloadStatus, number> = {
      preloading: 0,
      pending: 1,
      failed: 2,
      ready: 3,
    };

    return [...libraryTracks]
      .map((track) => {
        const status: WavePreloadStatus =
          currentTrackId === track.id
            ? 'preloading'
            : readyTrackIds[track.id]
            ? 'ready'
            : statusMap[track.id] || 'pending';
        return { track, status };
      })
      .sort((a, b) => rank[a.status] - rank[b.status])
      .slice(0, 60);
  }, [libraryTracks, currentTrackId, readyTrackIds, statusMap]);

  if (summary.totalCount === 0) return null;

  const isAllReady = summary.readyCount === summary.totalCount;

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
          isPreloading && !isPaused
            ? 'border-sky-500/35 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20'
            : isAllReady
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
            : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]'
        }`}
        title="View 60 FPS wave animation preload queue"
      >
        {isPreloading && !isPaused ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
        ) : isPaused && summary.remainingCount > 0 ? (
          <Pause className="h-3.5 w-3.5 text-amber-300" />
        ) : isAllReady ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <Waves className="h-3.5 w-3.5 text-sky-300" />
        )}
        <span className="tabular-nums">
          {isAllReady
            ? `60 FPS ${summary.readyCount}/${summary.totalCount}`
            : `Wave ${summary.readyCount}/${summary.totalCount}`}
        </span>
        {summary.remainingCount > 0 && isPreloading && !isPaused && (
          <span className="hidden sm:inline text-[11px] text-sky-300/80">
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
                    60 FPS Wave Preload Queue
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    {isPaused
                      ? 'Paused — resume to finish preloading'
                      : isPreloading
                      ? 'Preloading 60 FPS beat waves offline...'
                      : isAllReady
                      ? 'Every song is preloaded for locked 60 FPS'
                      : 'Queued for offline 60 FPS beat analysis'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  aria-label="Close wave preload queue"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Progress bar */}
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                  <span>
                    {summary.readyCount} at 60 FPS · {summary.processedCount}/
                    {summary.totalCount} processed
                  </span>
                  <span>{summary.progressPct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300"
                    style={{ width: `${summary.progressPct}%` }}
                  />
                </div>
              </div>

              {/* Stats grid */}
              <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-2 py-1.5">
                  <div className="text-sm font-semibold text-emerald-300 tabular-nums">
                    {summary.readyCount}
                  </div>
                  <div className="text-[10px] text-zinc-400">60 FPS</div>
                </div>
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 px-2 py-1.5">
                  <div className="text-sm font-semibold text-sky-300 tabular-nums">
                    {summary.remainingCount}
                  </div>
                  <div className="text-[10px] text-zinc-400">Remaining</div>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-2 py-1.5">
                  <div className="text-sm font-semibold text-amber-300 tabular-nums">
                    {summary.failedCount}
                  </div>
                  <div className="text-[10px] text-zinc-400">Failed</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2 py-1.5">
                  <div className="text-sm font-semibold text-white tabular-nums">
                    {summary.totalCount}
                  </div>
                  <div className="text-[10px] text-zinc-400">Total</div>
                </div>
              </div>

              {/* Currently preloading highlight */}
              {currentTrack && (
                <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-white">
                      {currentTrack.title}
                    </div>
                    <div className="truncate text-[11px] text-sky-200/75">
                      {currentTrack.artist}
                    </div>
                  </div>
                  <span className="shrink-0 text-[10px] font-medium uppercase tracking-wider text-sky-300">
                    Preloading
                  </span>
                </div>
              )}

              {/* Controls */}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/[0.12]"
                >
                  {isPaused ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-emerald-400" />
                      Resume Preload
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-amber-300" />
                      Pause Preload
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onRetryAll}
                  disabled={summary.failedCount === 0 && summary.remainingCount === 0}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-500/30 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Missing
                </button>
              </div>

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
                      {status === 'preloading' && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-sky-300">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Preloading
                        </span>
                      )}
                      {status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
                          <Clock className="h-3 w-3" />
                          Queued
                        </span>
                      )}
                      {status === 'ready' && (
                        <span className="inline-flex items-center gap-1 font-semibold text-[10px] text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" />
                          60 FPS
                        </span>
                      )}
                      {status === 'failed' && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                          <AlertCircle className="h-3 w-3" />
                          Failed
                        </span>
                      )}
                    </div>
                  </div>
                ))}
                {libraryTracks.length > queuePreview.length && (
                  <div className="pt-1 text-center text-[10px] text-zinc-500">
                    Showing first {queuePreview.length} of {libraryTracks.length} tracks
                  </div>
                )}
              </div>
            </div>
          </>,
          document.body
        )}
    </div>
  );
};
