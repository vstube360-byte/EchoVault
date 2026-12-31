import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpDown, Check, Download, Loader2, Play, Shuffle, Sparkles, Trash2 } from 'lucide-react';
import {
  LyricRecord,
  NavSection,
  PlaylistRecord,
  SortDirection,
  SortKey,
  TrackRecord,
} from '../types/music';
import type { SpotifySearchState } from '../hooks/useSpotifySearch';
import { formatBytes, formatTime } from '../utils/audioMetadata';
import { ArtworkTile } from './ArtworkTile';
import { AlbumGroup, ArtistGroup } from './library/libraryTypes';
import { TrackList } from './library/TrackList';
import { AlbumsView } from './library/AlbumsView';
import { ArtistsView } from './library/ArtistsView';
import { PlaylistsView } from './library/PlaylistsView';
import { RecycleBinView } from './library/RecycleBinView';

interface LibraryViewsProps {
  section: NavSection;
  tracks: TrackRecord[];
  trashedTracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  playlists: PlaylistRecord[];
  selectedAlbum: string | null;
  selectedArtist: string | null;
  selectedPlaylistId: string | null;
  searchQuery: string;
  sortKey: SortKey;
  sortDir: SortDirection;
  shuffleSeed?: number;
  currentTrackId: string | null;
  isPlaying: boolean;
  isOnline?: boolean;
  wordUpgradeCandidateCount?: number;
  isUpgradingWordSync?: boolean;
  onUpgradeToWordSync?: () => void;
  onChangeSort: (key: SortKey) => void;
  onPlayTrack: (track: TrackRecord, contextQueue: TrackRecord[]) => void;
  onPlayCollection: (queue: TrackRecord[], shuffle?: boolean) => void;
  onAddToQueue: (track: TrackRecord, playNext?: boolean) => void;
  onAddToPlaylist: (track: TrackRecord) => void;
  onRenameTrack: (track: TrackRecord) => void;
  onAutoRenameTrack?: (track: TrackRecord) => void;
  onDownloadTrack: (track: TrackRecord) => void;
  onDeleteTrack: (trackId: string) => void;
  onAttachLyrics: (track: TrackRecord) => void;
  onFetchOnlineLyricsForTrack: (track: TrackRecord) => void;
  onBrowseLyricVersions: (track: TrackRecord) => void;
  onOpenSyncEditorForTrack: (track: TrackRecord) => void;
  onSelectAlbum: (albumName: string | null) => void;
  onSelectArtist: (artistName: string | null) => void;
  onSelectPlaylist: (playlistId: string | null) => void;
  onCreatePlaylist: (name: string) => void;
  onRenamePlaylist: (playlistId: string, name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onToggleTrackInPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onReorderPlaylistTracks: (playlistId: string, fromIdx: number, toIdx: number) => void;
  onRestoreTrack: (trackId: string) => void;
  onPermanentDeleteTrack: (trackId: string) => void;
  onRestoreAllTrashed: () => void;
  onEmptyRecycleBin: () => void;
  onDeleteAllLyrics: () => void;
  onTriggerImportAudio: () => void;
  spotifySearch?: SpotifySearchState;
}

const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'addedAt', label: 'Recent' },
  { key: 'title', label: 'Title' },
  { key: 'artist', label: 'Artist' },
  { key: 'album', label: 'Album' },
  { key: 'duration', label: 'Length' },
  { key: 'shuffle', label: 'Shuffle' },
];

export const LibraryViews: React.FC<LibraryViewsProps> = React.memo(({
  section,
  tracks,
  trashedTracks,
  lyricsMap,
  playlists,
  selectedAlbum,
  selectedArtist,
  selectedPlaylistId,
  searchQuery,
  sortKey,
  sortDir,
  shuffleSeed = 0,
  currentTrackId,
  isPlaying,
  isOnline = true,
  wordUpgradeCandidateCount = 0,
  isUpgradingWordSync = false,
  onUpgradeToWordSync,
  onChangeSort,
  onPlayTrack,
  onPlayCollection,
  onAddToQueue,
  onAddToPlaylist,
  onRenameTrack,
  onAutoRenameTrack,
  onDownloadTrack,
  onDeleteTrack,
  onAttachLyrics,
  onFetchOnlineLyricsForTrack,
  onBrowseLyricVersions,
  onOpenSyncEditorForTrack,
  onSelectAlbum,
  onSelectArtist,
  onSelectPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onToggleTrackInPlaylist,
  onRemoveTrackFromPlaylist,
  onReorderPlaylistTracks,
  onRestoreTrack,
  onPermanentDeleteTrack,
  onRestoreAllTrashed,
  onEmptyRecycleBin,
  onDeleteAllLyrics,
  onTriggerImportAudio,
  spotifySearch,
}) => {
  const [confirmRemoveAllLyrics, setConfirmRemoveAllLyrics] = useState(false);

  const resetKey = `${section}:${selectedAlbum ?? ''}:${selectedArtist ?? ''}:${selectedPlaylistId ?? ''}`;
  useEffect(() => {
    setConfirmRemoveAllLyrics(false);
  }, [resetKey]);

  const filteredAndSortedTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = [...tracks];

    if (q) {
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q) ||
          t.format.toLowerCase().includes(q)
      );
    }

    const activeSortKey: SortKey = section === 'recent' ? 'addedAt' : sortKey;
    const activeDir: SortDirection = section === 'recent' ? 'desc' : sortDir;

    if (activeSortKey === 'shuffle') {
      let state = (shuffleSeed || 1) >>> 0;
      const nextRand = () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(nextRand() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    }

    list.sort((a, b) => {
      let cmp = 0;
      if (activeSortKey === 'addedAt') cmp = a.addedAt - b.addedAt;
      else if (activeSortKey === 'duration') cmp = a.duration - b.duration;
      else if (activeSortKey === 'title') cmp = a.title.localeCompare(b.title);
      else if (activeSortKey === 'artist') cmp = a.artist.localeCompare(b.artist);
      else if (activeSortKey === 'album') cmp = a.album.localeCompare(b.album);
      return activeDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [tracks, section, searchQuery, sortKey, sortDir, shuffleSeed]);

  const albums = useMemo(() => {
    const map = new Map<string, AlbumGroup & { artistKeys: Set<string> }>();
    const q = searchQuery.trim().toLowerCase();
    for (const t of tracks) {
      if (
        q &&
        !t.album.toLowerCase().includes(q) &&
        !t.artist.toLowerCase().includes(q) &&
        !t.title.toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = t.album.trim().toLowerCase();
      const artistKey = t.artist.trim().toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.tracks.push(t);
        existing.artistKeys.add(artistKey);
        if (existing.artistKeys.size > 1) {
          existing.artist = 'Various Artists';
        }
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(key, {
          name: t.album,
          artist: t.artist,
          artworkUrl: t.artworkUrl,
          dominantColor: t.dominantColor,
          tracks: [t],
          year: t.year,
          artistKeys: new Set([artistKey]),
        });
      }
    }
    return Array.from(map.values())
      .map(({ artistKeys: _unused, ...group }) => group)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [tracks, searchQuery]);

  const artists = useMemo(() => {
    const map = new Map<string, ArtistGroup>();
    const q = searchQuery.trim().toLowerCase();
    for (const t of tracks) {
      if (
        q &&
        !t.artist.toLowerCase().includes(q) &&
        !t.title.toLowerCase().includes(q) &&
        !t.album.toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = t.artist.trim().toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.tracks.push(t);
        existing.albums.add(t.album.trim().toLowerCase());
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(key, {
          name: t.artist,
          artworkUrl: t.artworkUrl,
          dominantColor: t.dominantColor,
          tracks: [t],
          albums: new Set([t.album.trim().toLowerCase()]),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [tracks, searchQuery]);

  const renderTrackList = (
    list: TrackRecord[],
    options?: { emptyHeading?: string; emptySub?: string }
  ) => (
    <TrackList
      list={list}
      lyricsMap={lyricsMap}
      currentTrackId={currentTrackId}
      isPlaying={isPlaying}
      resetKey={resetKey}
      emptyHeading={options?.emptyHeading}
      emptySub={options?.emptySub}
      onPlayTrack={onPlayTrack}
      onAddToQueue={onAddToQueue}
      onAddToPlaylist={onAddToPlaylist}
      onRenameTrack={onRenameTrack}
      onAutoRenameTrack={onAutoRenameTrack}
      onDownloadTrack={onDownloadTrack}
      onDeleteTrack={onDeleteTrack}
      onAttachLyrics={onAttachLyrics}
      onFetchOnlineLyricsForTrack={onFetchOnlineLyricsForTrack}
      onBrowseLyricVersions={onBrowseLyricVersions}
      onOpenSyncEditorForTrack={onOpenSyncEditorForTrack}
      onTriggerImportAudio={onTriggerImportAudio}
    />
  );

  if (section === 'albums') {
    return (
      <AlbumsView
        albums={albums}
        selectedAlbum={selectedAlbum}
        onSelectAlbum={onSelectAlbum}
        onPlayCollection={onPlayCollection}
        renderTrackList={renderTrackList}
      />
    );
  }

  if (section === 'artists') {
    return (
      <ArtistsView
        artists={artists}
        selectedArtist={selectedArtist}
        onSelectArtist={onSelectArtist}
        onPlayCollection={onPlayCollection}
        renderTrackList={renderTrackList}
      />
    );
  }

  if (section === 'playlists') {
    return (
      <PlaylistsView
        playlists={playlists}
        tracks={tracks}
        lyricsMap={lyricsMap}
        selectedPlaylistId={selectedPlaylistId}
        searchQuery={searchQuery}
        currentTrackId={currentTrackId}
        isPlaying={isPlaying}
        onSelectPlaylist={onSelectPlaylist}
        onCreatePlaylist={onCreatePlaylist}
        onRenamePlaylist={onRenamePlaylist}
        onDeletePlaylist={onDeletePlaylist}
        onToggleTrackInPlaylist={onToggleTrackInPlaylist}
        onRemoveTrackFromPlaylist={onRemoveTrackFromPlaylist}
        onReorderPlaylistTracks={onReorderPlaylistTracks}
        onPlayTrack={onPlayTrack}
        onPlayCollection={onPlayCollection}
      />
    );
  }

  if (section === 'trash') {
    return (
      <RecycleBinView
        trashedTracks={trashedTracks}
        searchQuery={searchQuery}
        onRestoreTrack={onRestoreTrack}
        onPermanentDeleteTrack={onPermanentDeleteTrack}
        onRestoreAllTrashed={onRestoreAllTrashed}
        onEmptyRecycleBin={onEmptyRecycleBin}
      />
    );
  }

  const heading = section === 'recent' ? 'Recently Added' : 'Songs';

  const totalSize = filteredAndSortedTracks.reduce((sum, t) => sum + t.fileSize, 0);
  const featuredTrack = filteredAndSortedTracks[0];

  return (
    <div className="space-y-6">
      {section === 'songs' && featuredTrack && !searchQuery && (
        <div
          className="relative overflow-hidden rounded-2xl border border-ev-border p-6 sm:p-7"
          style={{
            backgroundImage: `linear-gradient(125deg, ${featuredTrack.dominantColor}2A 0%, var(--ev-surface) 65%)`,
          }}
        >
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-5 min-w-0">
              <ArtworkTile
                src={featuredTrack.artworkUrl}
                alt={featuredTrack.title}
                dominantColor={featuredTrack.dominantColor}
                iconSize="lg"
                className="h-24 w-24 shrink-0 rounded-2xl shadow-xl sm:h-28 sm:w-28"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-ev-accent">Offline Vault Spotlight</p>
                <h1 className="font-display mt-1 text-2xl font-bold tracking-tight text-ev-text text-balance sm:text-3xl truncate">
                  {featuredTrack.title}
                </h1>
                <p className="mt-1 text-sm text-ev-muted truncate">
                  {featuredTrack.artist} · {featuredTrack.album} ·{' '}
                  <span className="font-mono-tabular">{formatTime(featuredTrack.duration)}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onPlayCollection(filteredAndSortedTracks, false)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 whitespace-nowrap"
              >
                <Play className="h-4 w-4 fill-current" />
                Play All
              </button>
              <button
                type="button"
                onClick={() => onPlayCollection(filteredAndSortedTracks, true)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2.5 text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
              >
                <Shuffle className="h-4 w-4 text-ev-accent" />
                Shuffle
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-ev-text">
              {heading}
            </h2>
            <p className="mt-1 text-xs text-ev-muted tabular-nums">
              {filteredAndSortedTracks.length}{' '}
              {filteredAndSortedTracks.length === 1 ? 'track' : 'tracks'} · {formatBytes(totalSize)} stored offline
            </p>
          </div>

          {section === 'songs' && onUpgradeToWordSync && wordUpgradeCandidateCount > 0 && (
            <button
              type="button"
              onClick={onUpgradeToWordSync}
              disabled={!isOnline || isUpgradingWordSync}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-ev-accent/35 bg-ev-accent/12 px-3 py-1.5 text-xs font-medium text-ev-accent transition-colors hover:bg-ev-accent/20 disabled:opacity-45 whitespace-nowrap"
              title="Scan line/plain synced songs for word-by-word lyrics"
            >
              {isUpgradingWordSync ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {isUpgradingWordSync
                  ? 'Upgrading Lyrics...'
                  : `Upgrade to Word (${wordUpgradeCandidateCount})`}
              </span>
            </button>
          )}

          {section === 'songs' && Object.keys(lyricsMap).length > 0 && (
            !confirmRemoveAllLyrics ? (
              <button
                type="button"
                onClick={() => setConfirmRemoveAllLyrics(true)}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-400/25 bg-red-500/[0.08] px-3 py-1.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/15 whitespace-nowrap"
                title="Remove stored lyrics from all songs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove All Lyrics</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/[0.08] px-2.5 py-1.5">
                <span className="text-xs font-medium text-red-300">
                  Remove lyrics from {Object.keys(lyricsMap).length}{' '}
                  {Object.keys(lyricsMap).length === 1 ? 'song' : 'songs'}?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteAllLyrics();
                    setConfirmRemoveAllLyrics(false);
                  }}
                  className="min-h-[30px] rounded-lg bg-red-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-600"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveAllLyrics(false)}
                  className="min-h-[30px] rounded-lg border border-ev-border px-2.5 py-1 text-xs text-ev-muted hover:text-ev-text"
                >
                  Cancel
                </button>
              </div>
            )
          )}
        </div>

        {section !== 'recent' && (
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-ev-border bg-ev-surface p-1">
            {SORT_OPTIONS.map((opt) => {
              const active = sortKey === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onChangeSort(opt.key)}
                  title={
                    opt.key === 'shuffle'
                      ? 'Shuffle song list (click again to reshuffle)'
                      : `Sort by ${opt.label}`
                  }
                  className={`relative flex min-h-[36px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active ? 'text-ev-text' : 'text-ev-muted hover:text-ev-text'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="library-sort-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-ev-hover"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                  {opt.key === 'shuffle' ? (
                    <Shuffle
                      className={`relative z-10 h-3 w-3 ${
                        active ? 'text-ev-accent' : 'opacity-70'
                      }`}
                    />
                  ) : (
                    active && <ArrowUpDown className="relative z-10 h-3 w-3 text-ev-accent" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!(
        spotifySearch?.isUrlQuery &&
        filteredAndSortedTracks.length === 0 &&
        (spotifySearch.isLoading || spotifySearch.results.length > 0 || Boolean(spotifySearch.error))
      ) &&
        renderTrackList(filteredAndSortedTracks, {
          emptyHeading: searchQuery
            ? `No results for "${searchQuery}"`
            : 'Your offline vault is empty',
          emptySub: 'Import audio files to build your library.',
        })}

      {searchQuery.trim().length > 0 &&
        isOnline &&
        spotifySearch &&
        spotifySearch.available &&
        (spotifySearch.isLoading || spotifySearch.results.length > 0 || Boolean(spotifySearch.error)) && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-semibold tracking-tight text-ev-text truncate">
                  {spotifySearch.resolvedTitle
                    ? spotifySearch.resolvedTitle
                    : spotifySearch.source === 'ytmusic'
                      ? 'YouTube Music'
                      : 'Spotify & YouTube Music'}
                </h3>
                <p className="mt-0.5 text-xs text-ev-muted tabular-nums">
                  {spotifySearch.isLoading
                    ? spotifySearch.isUrlQuery
                      ? 'Resolving link...'
                      : 'Searching...'
                    : spotifySearch.error
                      ? spotifySearch.error
                      : `${spotifySearch.results.length} ${
                          spotifySearch.results.length === 1 ? 'track' : 'tracks'
                        } · Download to offline vault`}
                </p>
              </div>

              {spotifySearch.results.length > 1 &&
                spotifySearch.resolvedKind &&
                spotifySearch.resolvedKind !== 'search' && (
                  <button
                    type="button"
                    disabled={spotifySearch.isDownloadingAll}
                    onClick={() => {
                      void spotifySearch.downloadAll(spotifySearch.results);
                    }}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-ev-accent px-3.5 py-1.5 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                  >
                    {spotifySearch.isDownloadingAll ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {spotifySearch.isDownloadingAll ? 'Downloading...' : 'Download All'}
                    </span>
                  </button>
                )}
            </div>

            {spotifySearch.isLoading && spotifySearch.results.length === 0 ? (
              <div className="flex items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-10 text-sm text-ev-muted">
                <Loader2 className="mr-2.5 h-4 w-4 animate-spin text-ev-accent" />
                <span>
                  {spotifySearch.isUrlQuery
                    ? 'Loading Spotify / YouTube Music link...'
                    : 'Searching Spotify & YouTube Music...'}
                </span>
              </div>
            ) : spotifySearch.results.length > 0 ? (
              <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface transition-colors duration-200">
                {spotifySearch.results.map((item, idx) => {
                  const dlState = spotifySearch.downloadStates[item.id] ?? 'idle';
                  const isDownloading = dlState === 'downloading';
                  const isDone = dlState === 'done';
                  return (
                    <div
                      key={item.id}
                      className="ev-track-row flex min-h-[68px] items-center gap-3.5 px-4 py-2.5 transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-ev-hover"
                    >
                      <div className="hidden w-7 shrink-0 items-center justify-center sm:flex">
                        <span className="font-mono-tabular text-xs text-ev-muted">
                          {(idx + 1).toString().padStart(2, '0')}
                        </span>
                      </div>

                      <ArtworkTile
                        src={item.coverUrl || undefined}
                        alt={`${item.album} cover art`}
                        dominantColor="#4E7BFF"
                        iconSize="sm"
                        className="h-12 w-12 shrink-0 rounded-xl shadow-sm"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-medium text-ev-text">
                          {item.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                          <span className="truncate max-w-[180px]">{item.artist}</span>
                          <span aria-hidden="true">·</span>
                          <span className="hidden truncate max-w-[180px] sm:inline">{item.album}</span>
                          <span className="hidden sm:inline" aria-hidden="true">·</span>
                          <span className="text-ev-accent">
                            {item.source === 'ytmusic' ? 'YouTube Music' : 'Spotify'}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {item.duration > 0 && (
                          <span className="font-mono-tabular mr-2 hidden text-xs text-ev-muted md:inline">
                            {formatTime(item.duration)}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => {
                            void spotifySearch.downloadTrack(item);
                          }}
                          className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                            isDone
                              ? 'text-ev-accent'
                              : dlState === 'error'
                                ? 'text-red-400 hover:bg-ev-hover'
                                : 'text-ev-muted hover:bg-ev-hover hover:text-ev-accent'
                          }`}
                          aria-label={
                            isDone
                              ? `Saved ${item.title}`
                              : isDownloading
                                ? `Downloading ${item.title}`
                                : `Download ${item.title} to offline vault`
                          }
                          title={
                            isDone
                              ? 'Saved to offline vault'
                              : dlState === 'error'
                                ? 'Download failed — click to retry'
                                : 'Download to offline vault'
                          }
                        >
                          {isDownloading ? (
                            <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                          ) : isDone ? (
                            <Check className="h-4 w-4 text-ev-accent" />
                          ) : (
                            <Download className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
    </div>
  );
});
