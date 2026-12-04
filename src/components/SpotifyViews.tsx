import React, { useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CloudOff,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  FileUp,
  ListX,
  LogOut,
  Music2,
  Play,
  Upload,
} from 'lucide-react';
import { SpotifyLikedTrack, SpotifySyncMeta, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import {
  downloadMissingSongsFile,
  formatMissingSongsText,
} from '../utils/spotify';

interface SpotifyViewsProps {
  mode: 'spotify' | 'missing';
  spotifyTracks: SpotifyLikedTrack[];
  spotifyMeta: SpotifySyncMeta | null;
  matchedById: Record<string, TrackRecord>;
  downloadedTracks: SpotifyLikedTrack[];
  missingTracks: SpotifyLikedTrack[];
  searchQuery: string;
  currentTrackId: string | null;
  onImportSpotifyFile: (file: File) => void;
  onClearSpotify: () => void;
  onPlayMatchedTrack: (track: TrackRecord) => void;
  onNavigateSection: (section: 'spotify' | 'missing') => void;
  onTriggerImportAudio: () => void;
  onCopySuccess: (message: string) => void;
}

export const SpotifyViews: React.FC<SpotifyViewsProps> = ({
  mode,
  spotifyTracks,
  spotifyMeta,
  matchedById,
  downloadedTracks,
  missingTracks,
  searchQuery,
  currentTrackId,
  onImportSpotifyFile,
  onClearSpotify,
  onPlayMatchedTrack,
  onNavigateSection,
  onTriggerImportAudio,
  onCopySuccess,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const matchesSearch = (t: SpotifyLikedTrack) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      t.album.toLowerCase().includes(q)
    );
  };

  const visibleSpotifyTracks = useMemo(
    () => spotifyTracks.filter(matchesSearch),
    [spotifyTracks, searchQuery]
  );

  const visibleMissingTracks = useMemo(
    () => missingTracks.filter(matchesSearch),
    [missingTracks, searchQuery]
  );

  const handleCopyText = async (text: string, key: string, toastMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      onCopySuccess(toastMsg);
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      onCopySuccess('Copy failed — please allow clipboard access.');
    }
  };

  const downloadedPct =
    spotifyTracks.length > 0
      ? Math.round((downloadedTracks.length / spotifyTracks.length) * 100)
      : 0;

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".json,.csv,.txt"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) onImportSpotifyFile(f);
        e.target.value = '';
      }}
      className="hidden"
      aria-label="Import Spotify Liked Songs file"
    />
  );

  const renderEmptyImportCard = () => (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#1DB954]/35 bg-[#1DB954]/12">
        <Disc3 className="h-6 w-6 text-[#1DB954]" />
      </div>
      <h3 className="font-display text-xl font-semibold text-ev-text">
        Import your Spotify Liked Songs file
      </h3>
      <p className="mt-2 max-w-md text-sm text-ev-muted">
        Upload an Exportify <code className="text-ev-text">.csv</code>, Spotify <code className="text-ev-text">YourLibrary.json</code>, or <code className="text-ev-text">.txt</code> song list. EchoVault matches songs by title against your offline vault and lists anything left out.
      </p>
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="mt-6 flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1DB954] px-5 py-2.5 text-sm font-semibold text-[#06130B] transition-opacity hover:opacity-90 whitespace-nowrap"
      >
        <FileUp className="h-4 w-4" />
        Import Liked Songs File
      </button>
    </div>
  );

  // =========================================================
  // SECTION 2: MISSING / LEFT OUT SONGS (NOT DOWNLOADED)
  // =========================================================
  if (mode === 'missing') {
    return (
      <div className="space-y-6">
        {hiddenFileInput}

        <div className="relative overflow-hidden rounded-2xl border border-ev-border bg-ev-surface p-6 sm:p-7">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
                <ListX className="h-3.5 w-3.5" />
                <span>Left Out from Vault</span>
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
                Not Downloaded from Spotify
              </h1>
              <p className="text-sm text-ev-muted tabular-nums">
                {spotifyTracks.length === 0
                  ? 'Import your Spotify Liked Songs file to see which songs are not downloaded yet.'
                  : `${missingTracks.length} of ${spotifyTracks.length} Spotify Liked ${
                      spotifyTracks.length === 1 ? 'song is' : 'songs are'
                    } not downloaded in EchoVault yet (${downloadedTracks.length} downloaded).`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onTriggerImportAudio}
                className="flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                <Upload className="h-4 w-4" />
                Import Audio Files
              </button>

              {missingTracks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        formatMissingSongsText(missingTracks),
                        'missing-all',
                        `Copied ${missingTracks.length} missing songs.`
                      )
                    }
                    className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
                  >
                    {copiedId === 'missing-all' ? (
                      <Check className="h-4 w-4 text-ev-accent" />
                    ) : (
                      <Copy className="h-4 w-4 text-ev-accent" />
                    )}
                    <span>{copiedId === 'missing-all' ? 'Copied' : 'Copy List'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadMissingSongsFile(missingTracks)}
                    className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
                  >
                    <Download className="h-4 w-4 text-ev-accent" />
                    <span>Export .TXT</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onNavigateSection('spotify')}
                className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text whitespace-nowrap"
              >
                <span>Spotify Liked</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {spotifyTracks.length > 0 && (
            <div className="mt-5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ev-muted tabular-nums">
                <span>Vault coverage</span>
                <span>{downloadedPct}% downloaded</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-ev-hover">
                <div
                  className="h-full rounded-full bg-[#1DB954] transition-all duration-500"
                  style={{ width: `${downloadedPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {spotifyTracks.length === 0 ? (
          renderEmptyImportCard()
        ) : visibleMissingTracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-16 text-center">
            <CheckCircle2 className="h-10 w-10 text-[#1DB954]" />
            <h3 className="font-display mt-4 text-xl font-semibold text-ev-text">
              {searchQuery
                ? `No missing songs match "${searchQuery}"`
                : 'Every Spotify Liked Song is in your vault'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-ev-muted">
              {searchQuery
                ? 'Try clearing your search filter to see all remaining songs.'
                : 'All imported Spotify Liked Songs matched tracks already stored offline in EchoVault.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface">
            {visibleMissingTracks.map((track, idx) => (
              <motion.div
                key={track.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, delay: Math.min(idx, 16) * 0.015 }}
                className="flex min-h-[68px] items-center justify-between gap-3.5 px-4 py-2.5 transition-colors hover:bg-ev-hover first:rounded-t-2xl last:rounded-b-2xl"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <span className="font-mono-tabular hidden w-7 shrink-0 text-center text-xs text-ev-muted sm:inline">
                    {(idx + 1).toString().padStart(2, '0')}
                  </span>

                  {track.artworkUrl ? (
                    <img
                      src={track.artworkUrl}
                      alt={track.album}
                      className="h-12 w-12 shrink-0 rounded-xl object-cover shadow-sm"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ev-elevated text-ev-muted">
                      <Music2 className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-medium text-ev-text">
                      {track.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                      <span className="truncate max-w-[200px]">{track.artist}</span>
                      <span aria-hidden="true">·</span>
                      <span className="hidden truncate max-w-[200px] sm:inline">{track.album}</span>
                      {track.durationMs > 0 && (
                        <>
                          <span className="hidden sm:inline" aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {formatTime(track.durationMs / 1000)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="hidden items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 md:inline-flex">
                    <CloudOff className="h-3 w-3" />
                    Not downloaded
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        `${track.artist} - ${track.title}`,
                        track.id,
                        `Copied "${track.artist} - ${track.title}"`
                      )
                    }
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-elevated hover:text-ev-text"
                    aria-label={`Copy ${track.title}`}
                    title="Copy Artist - Title"
                  >
                    {copiedId === track.id ? (
                      <Check className="h-4 w-4 text-ev-accent" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>

                  {track.spotifyUrl && (
                    <a
                      href={track.spotifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-elevated hover:text-[#1DB954]"
                      aria-label={`Open ${track.title} on Spotify`}
                      title="Open in Spotify"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // SECTION 1: SPOTIFY LIKED SONGS
  // =========================================================
  return (
    <div className="space-y-6">
      {hiddenFileInput}

      <div
        className="relative overflow-hidden rounded-2xl border border-ev-border p-6 sm:p-7"
        style={{
          backgroundImage: 'linear-gradient(125deg, rgba(29, 185, 84, 0.16) 0%, var(--ev-surface) 65%)',
        }}
      >
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#1DB954]/35 bg-[#1DB954]/12 px-3 py-1 text-xs font-medium text-[#1DB954]">
              <Disc3 className="h-3.5 w-3.5" />
              <span>{spotifyMeta?.displayName || 'Spotify Liked Songs'}</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
              Spotify Liked Songs
            </h1>
            <p className="text-sm text-ev-muted tabular-nums">
              {spotifyTracks.length === 0
                ? 'Import your Spotify Liked Songs (.csv, .json, or .txt) to match against your vault.'
                : `${spotifyTracks.length} liked ${
                    spotifyTracks.length === 1 ? 'song' : 'songs'
                  } · ${downloadedTracks.length} downloaded · ${missingTracks.length} left out`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[42px] items-center gap-2 rounded-xl bg-[#1DB954] px-4 py-2 text-xs font-semibold text-[#06130B] transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              <FileUp className="h-4 w-4" />
              <span>{spotifyTracks.length > 0 ? 'Import New File' : 'Import Liked Songs File'}</span>
            </button>

            {missingTracks.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateSection('missing')}
                className="flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                <ListX className="h-4 w-4" />
                <span>View {missingTracks.length} Not Downloaded</span>
              </button>
            )}

            {spotifyTracks.length > 0 && (
              <button
                type="button"
                onClick={onClearSpotify}
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-ev-border px-3 py-2 text-xs font-medium text-ev-muted transition-colors hover:border-red-400/35 hover:bg-red-500/12 hover:text-red-400 whitespace-nowrap"
                title="Clear imported Spotify list"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {spotifyTracks.length === 0 ? (
        renderEmptyImportCard()
      ) : visibleSpotifyTracks.length === 0 ? (
        <div className="rounded-2xl border border-ev-border bg-ev-surface px-6 py-12 text-center text-sm text-ev-muted">
          No Spotify Liked Songs match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface">
          {visibleSpotifyTracks.map((track, idx) => {
            const matchedVaultTrack = matchedById[track.id];
            const isCurrent = Boolean(matchedVaultTrack && matchedVaultTrack.id === currentTrackId);

            return (
              <div
                key={track.id}
                onClick={() => {
                  if (matchedVaultTrack) onPlayMatchedTrack(matchedVaultTrack);
                }}
                className={`flex min-h-[68px] items-center justify-between gap-3.5 px-4 py-2.5 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                  matchedVaultTrack
                    ? isCurrent
                      ? 'cursor-pointer bg-ev-accent/12'
                      : 'cursor-pointer hover:bg-ev-hover'
                    : 'hover:bg-ev-hover/50'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <span className="font-mono-tabular hidden w-7 shrink-0 text-center text-xs text-ev-muted sm:inline">
                    {(idx + 1).toString().padStart(2, '0')}
                  </span>

                  {track.artworkUrl ? (
                    <img
                      src={track.artworkUrl}
                      alt={track.album}
                      className="h-12 w-12 shrink-0 rounded-xl object-cover shadow-sm"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ev-elevated text-ev-muted">
                      <Music2 className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-[15px] font-medium ${
                        isCurrent ? 'text-ev-accent' : 'text-ev-text'
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                      <span className="truncate max-w-[200px]">{track.artist}</span>
                      <span aria-hidden="true">·</span>
                      <span className="hidden truncate max-w-[200px] sm:inline">{track.album}</span>
                      {track.durationMs > 0 && (
                        <>
                          <span className="hidden sm:inline" aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {formatTime(track.durationMs / 1000)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {matchedVaultTrack ? (
                    <>
                      <span className="hidden items-center gap-1 rounded-full border border-[#1DB954]/35 bg-[#1DB954]/12 px-2.5 py-1 text-[11px] font-medium text-[#1DB954] sm:inline-flex">
                        <CheckCircle2 className="h-3 w-3" />
                        Downloaded
                      </span>
                      <button
                        type="button"
                        onClick={() => onPlayMatchedTrack(matchedVaultTrack)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-ev-accent/15 text-ev-accent transition-colors hover:bg-ev-accent/25"
                        aria-label={`Play ${matchedVaultTrack.title} from vault`}
                        title="Play downloaded song"
                      >
                        <Play className="h-4 w-4 fill-current ml-0.5" />
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                      <CloudOff className="h-3 w-3" />
                      Not downloaded
                    </span>
                  )}

                  {track.spotifyUrl && (
                    <a
                      href={track.spotifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-elevated hover:text-[#1DB954]"
                      aria-label={`Open ${track.title} on Spotify`}
                      title="Open in Spotify"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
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
