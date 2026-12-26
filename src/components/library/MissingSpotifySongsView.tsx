import React, { useState } from 'react';
import {
  Check,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  ListX,
  Music2,
} from 'lucide-react';
import { SpotifyLikedTrack } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { downloadMissingSongsFile, formatMissingSongsText } from '../../utils/spotify';

interface MissingSpotifySongsViewProps {
  missingSpotifyTracks: SpotifyLikedTrack[];
  spotifyTotalCount: number;
  searchQuery: string;
  onTriggerImportLikedFile: () => void;
  onNotify: (message: string) => void;
}

export const MissingSpotifySongsView: React.FC<MissingSpotifySongsViewProps> = ({
  missingSpotifyTracks,
  spotifyTotalCount,
  searchQuery,
  onTriggerImportLikedFile,
  onNotify,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (spotifyTotalCount === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-14 text-center">
        <ListX className="h-8 w-8 text-amber-400" />
        <h3 className="font-display mt-3 text-lg font-semibold text-ev-text">
          Import your liked songs file first
        </h3>
        <p className="mt-1.5 max-w-md text-sm text-ev-muted">
          Upload an Exportify <code className="text-ev-text">.csv</code>, <code className="text-ev-text">YourLibrary.json</code>, or <code className="text-ev-text">.txt</code> song list to see which songs are not downloaded locally.
        </p>
        <button
          type="button"
          onClick={onTriggerImportLikedFile}
          className="mt-5 flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-xs font-semibold text-ev-on-accent hover:opacity-90"
        >
          <FileUp className="h-4 w-4" />
          Import Liked Songs File
        </button>
      </div>
    );
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredMissing = q
    ? missingSpotifyTracks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      )
    : missingSpotifyTracks;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ev-border bg-ev-surface px-5 py-4">
        <div className="text-xs text-ev-muted tabular-nums">
          <span className="font-semibold text-ev-text">{missingSpotifyTracks.length}</span> of{' '}
          {spotifyTotalCount} liked songs are not available locally
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTriggerImportLikedFile}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ev-border bg-ev-elevated px-3 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover"
          >
            <FileUp className="h-3.5 w-3.5 text-ev-accent" />
            Update Liked File
          </button>
          {missingSpotifyTracks.length > 0 && (
            <>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      formatMissingSongsText(missingSpotifyTracks)
                    );
                    setCopiedId('all');
                    onNotify(`Copied ${missingSpotifyTracks.length} missing songs.`);
                    window.setTimeout(() => setCopiedId(null), 1800);
                  } catch {
                    onNotify('Could not copy to clipboard.');
                  }
                }}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ev-border bg-ev-elevated px-3 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                {copiedId === 'all' ? (
                  <Check className="h-3.5 w-3.5 text-ev-accent" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-ev-accent" />
                )}
                {copiedId === 'all' ? 'Copied' : 'Copy List'}
              </button>
              <button
                type="button"
                onClick={() => downloadMissingSongsFile(missingSpotifyTracks)}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ev-border bg-ev-elevated px-3 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <Download className="h-3.5 w-3.5 text-ev-accent" />
                Export .TXT
              </button>
            </>
          )}
        </div>
      </div>

      {filteredMissing.length === 0 ? (
        <div className="rounded-2xl border border-ev-border bg-ev-surface px-6 py-12 text-center text-sm text-ev-muted">
          {searchQuery
            ? `No unavailable songs match "${searchQuery}".`
            : 'Every song in your imported liked songs file is available in your library!'}
        </div>
      ) : (
        <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface">
          {filteredMissing.map((item, idx) => (
            <div
              key={item.id}
              className="flex min-h-[64px] items-center justify-between gap-3.5 px-4 py-2.5 transition-colors hover:bg-ev-hover first:rounded-t-2xl last:rounded-b-2xl"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <span className="font-mono-tabular hidden w-7 shrink-0 text-center text-xs text-ev-muted sm:inline">
                  {(idx + 1).toString().padStart(2, '0')}
                </span>
                {item.artworkUrl ? (
                  <img
                    src={item.artworkUrl}
                    alt={item.album}
                    className="h-11 w-11 shrink-0 rounded-xl object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ev-elevated text-ev-muted">
                    <Music2 className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-ev-text">
                    {item.title}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                    <span className="truncate max-w-[200px]">{item.artist}</span>
                    <span aria-hidden="true">·</span>
                    <span className="hidden truncate max-w-[180px] sm:inline">
                      {item.album}
                    </span>
                    {item.durationMs > 0 && (
                      <>
                        <span className="hidden sm:inline" aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {formatTime(item.durationMs / 1000)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <span className="hidden items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 md:inline-flex">
                  <CloudOff className="h-3 w-3" />
                  Not available
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(`${item.artist} - ${item.title}`);
                      setCopiedId(item.id);
                      onNotify(`Copied "${item.artist} - ${item.title}"`);
                      window.setTimeout(() => setCopiedId(null), 1600);
                    } catch {
                      onNotify('Copy failed.');
                    }
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-elevated hover:text-ev-text"
                  title="Copy Artist - Title"
                  aria-label={`Copy ${item.title}`}
                >
                  {copiedId === item.id ? (
                    <Check className="h-4 w-4 text-ev-accent" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
                {item.spotifyUrl && (
                  <a
                    href={item.spotifyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-elevated hover:text-[#1DB954]"
                    title="Open in Spotify"
                    aria-label={`Open ${item.title} on Spotify`}
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
