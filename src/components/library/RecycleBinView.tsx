import React, { useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { TrackRecord } from '../../types/music';
import { formatBytes } from '../../utils/audioMetadata';
import { ArtworkTile } from '../ArtworkTile';

interface RecycleBinViewProps {
  trashedTracks: TrackRecord[];
  searchQuery: string;
  onRestoreTrack: (trackId: string) => void;
  onPermanentDeleteTrack: (trackId: string) => void;
  onRestoreAllTrashed: () => void;
  onEmptyRecycleBin: () => void;
}

export const RecycleBinView: React.FC<RecycleBinViewProps> = ({
  trashedTracks,
  searchQuery,
  onRestoreTrack,
  onPermanentDeleteTrack,
  onRestoreAllTrashed,
  onEmptyRecycleBin,
}) => {
  const [confirmEmptyBin, setConfirmEmptyBin] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (confirmEmptyBin && trashedTracks.length === 0) {
      setConfirmEmptyBin(false);
    }
    if (confirmDeleteId && !trashedTracks.some((t) => t.id === confirmDeleteId)) {
      setConfirmDeleteId(null);
    }
  }, [confirmDeleteId, confirmEmptyBin, trashedTracks]);

  const q = searchQuery.trim().toLowerCase();
  const visibleTrashed = q
    ? trashedTracks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      )
    : trashedTracks;
  const trashedBytes = trashedTracks.reduce((sum, t) => sum + (t.fileSize || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-ev-border bg-ev-surface p-6">
        <div>
          <div className="flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-red-400" />
            <h2 className="font-display text-2xl font-bold tracking-tight text-ev-text">
              Recycle Bin
            </h2>
          </div>
          <p className="mt-1.5 max-w-xl text-xs text-ev-muted">
            Deleted songs stay stored safely offline with their audio, artwork, lyrics, and 60 FPS waves until you restore them or permanently delete them.
          </p>
          <p className="mt-2 text-xs font-medium text-ev-text tabular-nums">
            {trashedTracks.length} {trashedTracks.length === 1 ? 'song' : 'songs'} ·{' '}
            {formatBytes(trashedBytes)} recoverable
          </p>
        </div>

        {trashedTracks.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onRestoreAllTrashed}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2 text-xs font-semibold text-ev-text transition-colors hover:bg-ev-hover"
            >
              <RotateCcw className="h-4 w-4 text-ev-accent" />
              <span>Restore All</span>
            </button>

            {confirmEmptyBin ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEmptyBin(false);
                    onEmptyRecycleBin();
                  }}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Confirm Empty Bin</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmEmptyBin(false)}
                  className="min-h-[44px] rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-muted hover:text-ev-text"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEmptyBin(true)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/12 px-4 py-2 text-xs font-semibold text-red-400 transition-colors hover:bg-red-500/20"
              >
                <Trash2 className="h-4 w-4" />
                <span>Empty Bin</span>
              </button>
            )}
          </div>
        )}
      </div>

      {visibleTrashed.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-ev-border px-6 py-16 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-ev-surface">
            <Trash2 className="h-6 w-6 text-ev-muted" />
          </div>
          <h3 className="font-display text-lg font-semibold text-ev-text">
            {searchQuery ? 'No deleted songs match your search' : 'Recycle Bin is empty'}
          </h3>
          <p className="mt-1.5 max-w-sm text-sm text-ev-muted">
            {searchQuery
              ? 'Clear your search query to view all songs in the Recycle Bin.'
              : 'Songs you remove from your library will appear here so you can restore them anytime.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleTrashed.map((track) => {
            const deletedLabel = track.deletedAt
              ? new Date(track.deletedAt).toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '';

            return (
              <div
                key={track.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ev-border bg-ev-surface px-3.5 py-3 sm:px-4"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <ArtworkTile
                    src={track.artworkUrl}
                    alt={track.title}
                    dominantColor={track.dominantColor}
                    iconSize="sm"
                    className="h-12 w-12 shrink-0 rounded-xl opacity-80"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-ev-text">
                      {track.title}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-ev-muted">
                      {track.artist} · {track.album} · {formatBytes(track.fileSize)}
                      {deletedLabel ? ` · Deleted ${deletedLabel}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRestoreTrack(track.id)}
                    className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-ev-accent/35 bg-ev-accent/12 px-3.5 py-2 text-xs font-semibold text-ev-accent transition-colors hover:bg-ev-accent/20"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Restore</span>
                  </button>
                  {confirmDeleteId === track.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onPermanentDeleteTrack(track.id);
                        }}
                        className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-500 px-3.5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                        aria-label={`Confirm permanent deletion of ${track.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Confirm</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-muted hover:text-ev-text"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(track.id)}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/20"
                      aria-label={`Delete ${track.title} forever`}
                      title="Delete permanently from offline storage"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Delete Forever</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
