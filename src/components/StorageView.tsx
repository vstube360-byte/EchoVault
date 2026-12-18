import React, { useState } from 'react';
import {
  Archive,
  Download,
  FileText,
  FolderArchive,
  HardDrive,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { LyricRecord, StorageBreakdown, TrackRecord } from '../types/music';
import { formatBytes, formatTime } from '../utils/audioMetadata';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { ArtworkTile } from './ArtworkTile';
import { OfflineReadyButton } from './OfflineReadyButton';

interface StorageViewProps {
  breakdown: StorageBreakdown;
  tracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  isOnline: boolean;
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  onLoadOffline: () => void;
  onDownloadTrack: (track: TrackRecord) => void;
  onDeleteTrack: (trackId: string) => void;
  onDeleteAllLyrics: () => void;
  onClearAll: () => void;
  onRequestPersistence: () => Promise<boolean>;
  onTriggerImportAudio: () => void;
  onTriggerBatchImportLyrics: () => void;
  zipBusyLabel?: string | null;
  onExportAllZip: () => void;
  onTriggerImportZip: () => void;
}

export const StorageView: React.FC<StorageViewProps> = ({
  breakdown,
  tracks,
  lyricsMap,
  isOnline,
  offlineStatus,
  isCachingOffline,
  offlineProgress,
  onLoadOffline,
  onDownloadTrack,
  onDeleteTrack,
  onDeleteAllLyrics,
  onClearAll,
  onRequestPersistence,
  onTriggerImportAudio,
  onTriggerBatchImportLyrics,
  zipBusyLabel = null,
  onExportAllZip,
  onTriggerImportZip,
}) => {
  const userTrackCount = tracks.filter((t) => !t.isSample).length;
  const storedLyricCount = Object.keys(lyricsMap).length;
  const isZipBusy = Boolean(zipBusyLabel);
  const [confirmClearLyrics, setConfirmClearLyrics] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [persistMessage, setPersistMessage] = useState<string | null>(null);

  const sortedBySize = [...tracks].sort((a, b) => b.fileSize - a.fileSize);
  const total = Math.max(1, breakdown.totalVaultBytes);
  const audioPct = Math.round((breakdown.audioBytes / total) * 100);
  const artPct = Math.round((breakdown.artworkBytes / total) * 100);
  const lyricPct = Math.max(breakdown.lyricsBytes > 0 ? 1 : 0, Math.round((breakdown.lyricsBytes / total) * 100));

  const quotaPct =
    breakdown.browserQuota && breakdown.browserUsage
      ? Math.min(100, (breakdown.browserUsage / breakdown.browserQuota) * 100)
      : null;

  const handlePersist = async () => {
    const granted = await onRequestPersistence();
    setPersistMessage(
      granted
        ? 'Persistent offline storage granted by browser.'
        : 'Browser manages storage eviction automatically in this context.'
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
            Offline Vault & Storage
          </h1>
          <p className="mt-1 text-sm text-ev-muted">
            {isOnline
              ? 'Connected · Load the offline bundle to open EchoVault without Wi-Fi'
              : 'Offline mode active · Playing directly from local storage'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onTriggerImportAudio}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
          >
            <Upload className="h-4 w-4" />
            Import Audio
          </button>
          <button
            type="button"
            onClick={onTriggerBatchImportLyrics}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-4 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover whitespace-nowrap"
          >
            <FileText className="h-4 w-4 text-ev-accent" />
            Batch Match Lyrics
          </button>
          <button
            type="button"
            onClick={onExportAllZip}
            disabled={isZipBusy || userTrackCount === 0}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-4 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            title={
              userTrackCount === 0
                ? 'Import songs first to download a ZIP backup'
                : 'Download all stored songs and synced lyrics as a single .zip archive'
            }
          >
            {isZipBusy ? (
              <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
            ) : (
              <Archive className="h-4 w-4 text-ev-accent" />
            )}
            Download All (.zip)
          </button>
          <button
            type="button"
            onClick={onTriggerImportZip}
            disabled={isZipBusy}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-4 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            title="Import songs and lyrics from an EchoVault .zip backup or folder archive"
          >
            <FolderArchive className="h-4 w-4 text-ev-accent" />
            Import (.zip)
          </button>
        </div>
      </div>

      {zipBusyLabel && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-xl border border-ev-accent/35 bg-ev-accent/10 px-4 py-3 text-xs font-medium text-ev-text"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />
          <span className="truncate">{zipBusyLabel}</span>
        </div>
      )}

      {/* Prominent Load Offline App Bundle Card */}
      <OfflineReadyButton
        status={offlineStatus}
        isCaching={isCachingOffline}
        progress={offlineProgress}
        isOnline={isOnline}
        onLoadOffline={onLoadOffline}
        variant="card"
      />

      {/* Primary Storage Summary Strip */}
      <div className="rounded-2xl border border-ev-border bg-ev-surface p-6 space-y-6">
        <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          <div>
            <div className="text-xs text-ev-muted">Vault Footprint</div>
            <div className="font-display font-mono-tabular mt-1 text-2xl font-bold text-ev-text">
              {formatBytes(breakdown.totalVaultBytes)}
            </div>
            <div className="mt-1 text-xs text-ev-muted tabular-nums">
              {breakdown.trackCount} audio {breakdown.trackCount === 1 ? 'file' : 'files'}
            </div>
          </div>

          <div>
            <div className="text-xs text-ev-muted">Audio Blobs</div>
            <div className="font-display font-mono-tabular mt-1 text-2xl font-bold text-ev-accent">
              {formatBytes(breakdown.audioBytes)}
            </div>
            <div className="mt-1 text-xs text-ev-muted tabular-nums">
              {audioPct}% of vault
            </div>
          </div>

          <div>
            <div className="text-xs text-ev-muted">Lyrics & Artwork</div>
            <div className="font-display font-mono-tabular mt-1 text-2xl font-bold text-ev-text">
              {formatBytes(breakdown.artworkBytes + breakdown.lyricsBytes)}
            </div>
            <div className="mt-1 text-xs text-ev-muted tabular-nums">
              {breakdown.lyricCount} lyric {breakdown.lyricCount === 1 ? 'file' : 'files'} synced
            </div>
          </div>

          <div>
            <div className="text-xs text-ev-muted">Device Quota</div>
            <div className="font-display font-mono-tabular mt-1 text-2xl font-bold text-ev-text">
              {breakdown.browserQuota ? formatBytes(breakdown.browserQuota) : 'Local'}
            </div>
            <div className="mt-1 text-xs text-ev-muted tabular-nums">
              {quotaPct !== null ? `${quotaPct.toFixed(2)}% browser storage used` : 'IndexedDB active'}
            </div>
          </div>
        </div>

        {/* Segmented Proportion Bar */}
        <div className="space-y-2.5">
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-ev-hover">
            <div
              className="h-full bg-ev-accent transition-all duration-300"
              style={{ width: `${audioPct}%` }}
              title={`Audio: ${formatBytes(breakdown.audioBytes)}`}
            />
            <div
              className="h-full bg-[#6488A6] transition-all duration-300"
              style={{ width: `${artPct}%` }}
              title={`Artwork: ${formatBytes(breakdown.artworkBytes)}`}
            />
            <div
              className="h-full bg-[#7A9E8E] transition-all duration-300"
              style={{ width: `${lyricPct}%` }}
              title={`Lyrics: ${formatBytes(breakdown.lyricsBytes)}`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-ev-muted">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm bg-ev-accent" />
              Audio ({formatBytes(breakdown.audioBytes)})
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#6488A6]" />
              Artwork ({formatBytes(breakdown.artworkBytes)})
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#7A9E8E]" />
              Lyrics ({formatBytes(breakdown.lyricsBytes)})
            </span>
          </div>
        </div>

        {/* Persistence & Maintenance Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ev-border pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handlePersist}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover whitespace-nowrap"
            >
              <ShieldCheck className="h-4 w-4 text-ev-accent" />
              {breakdown.persisted ? 'Persistent Storage Enabled' : 'Request Persistent Storage'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!confirmClearLyrics ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  setConfirmClearLyrics(true);
                }}
                disabled={storedLyricCount === 0}
                className="flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.08] px-3.5 py-2 text-xs font-medium text-amber-300 hover:bg-amber-500/15 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete All Lyrics
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-amber-300">
                  Delete lyrics from all {storedLyricCount} {storedLyricCount === 1 ? 'song' : 'songs'}?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteAllLyrics();
                    setConfirmClearLyrics(false);
                  }}
                  className="min-h-[38px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearLyrics(false)}
                  className="min-h-[38px] rounded-lg border border-ev-border px-3 py-1.5 text-xs text-ev-muted hover:text-ev-text"
                >
                  Cancel
                </button>
              </div>
            )}

            {!confirmClear ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmClearLyrics(false);
                  setConfirmClear(true);
                }}
                disabled={tracks.length === 0 && breakdown.totalVaultBytes === 0}
                className="flex min-h-[40px] items-center gap-2 rounded-xl border border-red-400/25 bg-red-500/[0.08] px-3.5 py-2 text-xs font-medium text-red-400 hover:bg-red-500/15 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Vault
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-red-400">Remove all offline files?</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="min-h-[38px] rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-600"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[38px] rounded-lg border border-ev-border px-3 py-1.5 text-xs text-ev-muted hover:text-ev-text"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {persistMessage && <p className="text-xs text-ev-accent">{persistMessage}</p>}
      </div>

      {/* Largest Stored Tracks Breakdown */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-ev-text">
            Stored Files by Size
          </h2>
          <span className="text-xs text-ev-muted tabular-nums">{sortedBySize.length} items</span>
        </div>

        {sortedBySize.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface py-12 text-center">
            <HardDrive className="h-8 w-8 text-ev-muted" />
            <p className="mt-3 text-sm text-ev-muted">No audio files stored in IndexedDB.</p>
          </div>
        ) : (
          <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface">
            {sortedBySize.map((track) => {
              const lyric = lyricsMap[track.id];
              return (
                <div
                  key={track.id}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <ArtworkTile
                      src={track.artworkUrl}
                      alt={track.title}
                      dominantColor={track.dominantColor}
                      iconSize="sm"
                      className="h-11 w-11 shrink-0 rounded-xl"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ev-text">
                        {track.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                        <span className="truncate">{track.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span>{track.format}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{formatTime(track.duration)}</span>
                        {lyric && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-ev-accent">
                              {lyric.format.toUpperCase()} lyrics
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono-tabular mr-1 text-xs font-medium text-ev-text">
                      {formatBytes(track.fileSize)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDownloadTrack(track)}
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent"
                      aria-label={`Download ${track.title}`}
                      title={`Download song (.${track.format.toLowerCase()})`}
                    >
                      <Download className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTrack(track.id)}
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-red-500/12 hover:text-red-400"
                      aria-label={`Move ${track.title} to Recycle Bin`}
                      title="Move to Recycle Bin"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
