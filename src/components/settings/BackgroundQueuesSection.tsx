import React, { useMemo } from 'react';
import {
  Download,
  Globe,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Waves,
  WifiOff,
} from 'lucide-react';
import { TrackRecord } from '../../types/music';
import {
  useArtworkQueueStore,
  useLyricsQueueStore,
  useWaveQueueStore,
} from '../../utils/backgroundStore';

interface BackgroundQueuesSectionProps {
  libraryTracks: TrackRecord[];
  hasLyricsMap: Record<string, boolean>;
  skippedLyricsSyncIds?: string[];
  isOnline: boolean;
  wordUpgradeCandidateCount?: number;
  isUpgradingWordSync?: boolean;
  onToggleLyricsQueuePause: () => void;
  onRetryMissingLyrics: () => void;
  onUpgradeToWordSync?: () => void;
  onStartArtworkQueue: () => void;
  onToggleArtworkQueuePause: () => void;
  onRetryMissingArtwork: () => void;
  onToggleWaveQueuePause: () => void;
  onRetryMissingWaves: () => void;
}

export const BackgroundQueuesSection: React.FC<BackgroundQueuesSectionProps> = ({
  libraryTracks,
  hasLyricsMap,
  skippedLyricsSyncIds = [],
  isOnline,
  wordUpgradeCandidateCount = 0,
  isUpgradingWordSync = false,
  onToggleLyricsQueuePause,
  onRetryMissingLyrics,
  onUpgradeToWordSync,
  onStartArtworkQueue,
  onToggleArtworkQueuePause,
  onRetryMissingArtwork,
  onToggleWaveQueuePause,
  onRetryMissingWaves,
}) => {
  const lyricsQueue = useLyricsQueueStore();
  const artworkQueue = useArtworkQueueStore();
  const waveQueue = useWaveQueueStore();

  const lyricsSummary = useMemo(() => {
    const skippedSet = new Set(skippedLyricsSyncIds);
    let savedCount = 0;
    let notFoundCount = 0;
    let skippedCount = 0;
    let remainingCount = 0;
    for (const track of libraryTracks) {
      if (hasLyricsMap[track.id]) savedCount++;
      else if (skippedSet.has(track.id) || lyricsQueue.statusMap[track.id] === 'skipped') skippedCount++;
      else if (lyricsQueue.statusMap[track.id] === 'not_found') notFoundCount++;
      else remainingCount++;
    }
    const totalCount = libraryTracks.length;
    const progressPct =
      totalCount > 0 ? Math.round(((savedCount + notFoundCount + skippedCount) / totalCount) * 100) : 0;
    const activeIdSet = new Set<string>(lyricsQueue.activeTrackIds);
    if (lyricsQueue.activeTrackId) activeIdSet.add(lyricsQueue.activeTrackId);
    const activeTracksList = libraryTracks.filter((t) => activeIdSet.has(t.id));
    return { totalCount, savedCount, notFoundCount, skippedCount, remainingCount, progressPct, activeTracksList };
  }, [libraryTracks, hasLyricsMap, skippedLyricsSyncIds, lyricsQueue.statusMap, lyricsQueue.activeTrackId, lyricsQueue.activeTrackIds]);

  const artworkSummary = useMemo(() => {
    let savedCount = 0;
    let notFoundCount = 0;
    let remainingCount = 0;
    for (const track of libraryTracks) {
      if (artworkQueue.savedIds[track.id]) savedCount++;
      else if (artworkQueue.statusMap[track.id] === 'not_found') notFoundCount++;
      else remainingCount++;
    }
    const totalCount = libraryTracks.length;
    const progressPct =
      totalCount > 0 ? Math.round(((savedCount + notFoundCount) / totalCount) * 100) : 0;
    const activeIdSet = new Set<string>(artworkQueue.activeTrackIds);
    const activeTracksList = libraryTracks.filter((t) => activeIdSet.has(t.id));
    return { totalCount, savedCount, notFoundCount, remainingCount, progressPct, activeTracksList };
  }, [libraryTracks, artworkQueue.savedIds, artworkQueue.statusMap, artworkQueue.activeTrackIds]);

  const waveSummary = useMemo(() => {
    let readyCount = 0;
    let failedCount = 0;
    let remainingCount = 0;
    for (const track of libraryTracks) {
      if (waveQueue.readyIds[track.id]) readyCount++;
      else if (waveQueue.statusMap[track.id] === 'failed') failedCount++;
      else remainingCount++;
    }
    const totalCount = libraryTracks.length;
    const progressPct = totalCount > 0 ? Math.round(((readyCount + failedCount) / totalCount) * 100) : 0;
    const activeTrack = waveQueue.activeTrackId
      ? libraryTracks.find((t) => t.id === waveQueue.activeTrackId) ?? null
      : null;
    return { totalCount, readyCount, failedCount, remainingCount, progressPct, activeTrack };
  }, [libraryTracks, waveQueue.readyIds, waveQueue.statusMap, waveQueue.activeTrackId]);

  return (
    <section aria-labelledby="settings-queues-heading" className="space-y-4">
      <div>
        <h3 id="settings-queues-heading" className="font-display text-base font-semibold text-ev-text">
          Background Queues
        </h3>
        <p className="mt-1 text-xs text-ev-muted">
          Manage offline lyrics syncing, artwork downloads, and 60 FPS visualizer beat preloading.
        </p>
      </div>

      {libraryTracks.length === 0 ? (
        <p className="text-xs text-ev-muted">
          Import songs to manage lyrics, artwork downloads, and wave preloading.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Lyrics Queue */}
            <div className="flex flex-col rounded-xl border border-ev-border bg-ev-bg/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                    {!isOnline ? (
                      <WifiOff className="h-4 w-4 text-ev-muted" />
                    ) : lyricsQueue.isSyncing && !lyricsQueue.isPaused ? (
                      <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                    ) : (
                      <Globe className="h-4 w-4 text-ev-accent" />
                    )}
                    <span>Lyrics Auto-Sync</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ev-muted tabular-nums">
                    <span>{lyricsSummary.savedCount} saved</span>
                    <span aria-hidden="true">·</span>
                    <span>{lyricsSummary.remainingCount} left</span>
                    {lyricsSummary.notFoundCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{lyricsSummary.notFoundCount} missed</span>
                      </>
                    )}
                    {lyricsSummary.skippedCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{lyricsSummary.skippedCount} skipped</span>
                      </>
                    )}
                  </div>
                </div>
                <span className="font-mono-tabular text-xs font-medium text-ev-text">
                  {lyricsSummary.savedCount}/{lyricsSummary.totalCount}
                </span>
              </div>

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
                <div
                  className="h-full rounded-full bg-ev-accent transition-all duration-300"
                  style={{ width: `${lyricsSummary.progressPct}%` }}
                />
              </div>

              {lyricsSummary.activeTracksList.length > 0 && (
                <p className="mt-2 truncate text-xs text-ev-muted">
                  Syncing{' '}
                  <span className="text-ev-text">
                    {lyricsSummary.activeTracksList.map((t) => t.title).join(', ')}
                  </span>
                </p>
              )}

              <div className="mt-auto pt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleLyricsQueuePause}
                  disabled={!isOnline && !lyricsQueue.isPaused}
                  className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                >
                  {lyricsQueue.isPaused ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-ev-accent" />
                      <span>Resume</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-ev-accent" />
                      <span>Pause</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onRetryMissingLyrics}
                  disabled={
                    !isOnline ||
                    (lyricsSummary.notFoundCount === 0 && lyricsSummary.remainingCount === 0)
                  }
                  className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-ev-accent" />
                  <span>Retry</span>
                </button>
                {onUpgradeToWordSync && (
                  <button
                    type="button"
                    onClick={onUpgradeToWordSync}
                    disabled={!isOnline || wordUpgradeCandidateCount === 0 || isUpgradingWordSync}
                    className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-ev-accent/35 bg-ev-accent/12 px-3 py-2 text-xs font-semibold text-ev-accent transition-colors hover:bg-ev-accent/20 disabled:opacity-45 whitespace-nowrap"
                  >
                    {isUpgradingWordSync ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {isUpgradingWordSync
                        ? 'Upgrading...'
                        : `Upgrade to Word (${wordUpgradeCandidateCount})`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Artwork & GIFs Queue (Manual Start Only) */}
            <div className="flex flex-col rounded-xl border border-ev-border bg-ev-bg/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                    {!isOnline ? (
                      <WifiOff className="h-4 w-4 text-ev-muted" />
                    ) : artworkQueue.isDownloading && !artworkQueue.isPaused ? (
                      <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                    ) : (
                      <ImageIcon className="h-4 w-4 text-ev-accent" />
                    )}
                    <span>Artwork &amp; GIFs</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ev-muted tabular-nums">
                    <span>{artworkSummary.savedCount} saved</span>
                    <span aria-hidden="true">·</span>
                    <span>{artworkSummary.remainingCount} queued</span>
                    {artworkSummary.notFoundCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{artworkSummary.notFoundCount} missed</span>
                      </>
                    )}
                  </div>
                </div>
                <span className="font-mono-tabular text-xs font-medium text-ev-text">
                  {artworkSummary.savedCount}/{artworkSummary.totalCount}
                </span>
              </div>

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
                <div
                  className="h-full rounded-full bg-ev-accent transition-all duration-300"
                  style={{ width: `${artworkSummary.progressPct}%` }}
                />
              </div>

              {artworkSummary.activeTracksList.length > 0 && (
                <p className="mt-2 truncate text-xs text-ev-muted">
                  Saving{' '}
                  <span className="text-ev-text">
                    {artworkSummary.activeTracksList.map((t) => t.title).join(', ')}
                  </span>
                </p>
              )}

              <div className="mt-auto pt-3 flex flex-wrap items-center gap-2">
                {!artworkQueue.hasStarted ? (
                  <button
                    type="button"
                    onClick={onStartArtworkQueue}
                    disabled={!isOnline || artworkSummary.remainingCount === 0}
                    className="flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-ev-accent px-3 py-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Start Download</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onToggleArtworkQueuePause}
                      disabled={!isOnline && !artworkQueue.isPaused}
                      className="flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                    >
                      {artworkQueue.isPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Pause</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onRetryMissingArtwork}
                      disabled={
                        !isOnline ||
                        (artworkSummary.notFoundCount === 0 && artworkSummary.remainingCount === 0)
                      }
                      className="flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-ev-accent" />
                      <span>Retry</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-ev-border bg-ev-bg/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                  {waveQueue.isPreloading && !waveQueue.isPaused ? (
                    <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                  ) : (
                    <Waves className="h-4 w-4 text-ev-accent" />
                  )}
                  <span>60 FPS Wave Preload</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ev-muted tabular-nums">
                  <span>{waveSummary.readyCount} ready</span>
                  <span aria-hidden="true">·</span>
                  <span>{waveSummary.remainingCount} queued</span>
                  {waveSummary.failedCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{waveSummary.failedCount} failed</span>
                    </>
                  )}
                </div>
              </div>
              <span className="font-mono-tabular text-xs font-medium text-ev-text">
                {waveSummary.readyCount}/{waveSummary.totalCount}
              </span>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
              <div
                className="h-full rounded-full bg-ev-accent transition-all duration-300"
                style={{ width: `${waveSummary.progressPct}%` }}
              />
            </div>

            {waveSummary.activeTrack && (
              <p className="mt-2 truncate text-xs text-ev-muted">
                Preloading: <span className="text-ev-text">{waveSummary.activeTrack.title}</span>
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleWaveQueuePause}
                className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
              >
                {waveQueue.isPaused ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-ev-accent" />
                    <span>Resume Preload</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-ev-accent" />
                    <span>Pause Preload</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onRetryMissingWaves}
                disabled={waveSummary.failedCount === 0 && waveSummary.remainingCount === 0}
                className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5 text-ev-accent" />
                <span>Retry Missing</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
