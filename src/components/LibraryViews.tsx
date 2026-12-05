import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  FolderPlus,
  Globe,
  Heart,
  ListPlus,
  ListX,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  LyricRecord,
  NavSection,
  PlaylistRecord,
  SortDirection,
  SortKey,
  SpotifyLikedTrack,
  TrackRecord,
} from '../types/music';
import { formatBytes, formatTime } from '../utils/audioMetadata';
import { downloadLyricsFile } from '../utils/lyricsParser';
import { downloadMissingSongsFile, formatMissingSongsText } from '../utils/spotify';
import { ArtworkTile } from './ArtworkTile';

interface LibraryViewsProps {
  section: NavSection;
  tracks: TrackRecord[];
  trashedTracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  playlists: PlaylistRecord[];
  missingSpotifyTracks: SpotifyLikedTrack[];
  spotifyTotalCount: number;
  showNotAvailableOnly: boolean;
  onToggleNotAvailable: () => void;
  onTriggerImportLikedFile: () => void;
  onNotify: (message: string) => void;
  selectedAlbum: string | null;
  selectedArtist: string | null;
  selectedPlaylistId: string | null;
  searchQuery: string;
  sortKey: SortKey;
  sortDir: SortDirection;
  shuffleSeed?: number;
  currentTrackId: string | null;
  isPlaying: boolean;
  onChangeSort: (key: SortKey) => void;
  onPlayTrack: (track: TrackRecord, contextQueue: TrackRecord[]) => void;
  onPlayCollection: (queue: TrackRecord[], shuffle?: boolean) => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (track: TrackRecord, playNext?: boolean) => void;
  onDownloadTrack: (track: TrackRecord) => void;
  onDeleteTrack: (trackId: string) => void;
  onAttachLyrics: (track: TrackRecord) => void;
  onFetchOnlineLyricsForTrack: (track: TrackRecord) => void;
  onOpenSyncEditorForTrack: (track: TrackRecord) => void;
  onSelectAlbum: (albumName: string | null) => void;
  onSelectArtist: (artistName: string | null) => void;
  onSelectPlaylist: (playlistId: string | null) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onRestoreTrack: (trackId: string) => void;
  onPermanentDeleteTrack: (trackId: string) => void;
  onRestoreAllTrashed: () => void;
  onEmptyRecycleBin: () => void;
  onTriggerImportAudio: () => void;
}

export const LibraryViews: React.FC<LibraryViewsProps> = React.memo(({
  section,
  tracks,
  trashedTracks,
  lyricsMap,
  playlists,
  missingSpotifyTracks,
  spotifyTotalCount,
  showNotAvailableOnly,
  onToggleNotAvailable,
  onTriggerImportLikedFile,
  onNotify,
  selectedAlbum,
  selectedArtist,
  selectedPlaylistId,
  searchQuery,
  sortKey,
  sortDir,
  shuffleSeed = 0,
  currentTrackId,
  isPlaying,
  onChangeSort,
  onPlayTrack,
  onPlayCollection,
  onToggleFavorite,
  onAddToQueue,
  onDownloadTrack,
  onDeleteTrack,
  onAttachLyrics,
  onFetchOnlineLyricsForTrack,
  onOpenSyncEditorForTrack,
  onSelectAlbum,
  onSelectArtist,
  onSelectPlaylist,
  onCreatePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onRestoreTrack,
  onPermanentDeleteTrack,
  onRestoreAllTrashed,
  onEmptyRecycleBin,
  onTriggerImportAudio,
}) => {
  const [openMenu, setOpenMenu] = useState<{
    track: TrackRecord;
    top: number;
    left: number;
    openUp: boolean;
    playlistId?: string;
  } | null>(null);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmEmptyBin, setConfirmEmptyBin] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setOpenMenu(null);
    setConfirmEmptyBin(false);
  }, [section, selectedAlbum, selectedArtist, selectedPlaylistId]);

  React.useEffect(() => {
    if (!openMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    const onResize = () => setOpenMenu(null);
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpenMenu(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [openMenu]);

  const filteredAndSortedTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = [...tracks];

    if (section === 'favorites') {
      list = list.filter((t) => t.isFavorite);
    }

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
    const map = new Map<
      string,
      { name: string; artist: string; artworkUrl?: string; dominantColor: string; tracks: TrackRecord[]; year?: number }
    >();
    const q = searchQuery.trim().toLowerCase();
    for (const t of tracks) {
      if (q && !t.album.toLowerCase().includes(q) && !t.artist.toLowerCase().includes(q) && !t.title.toLowerCase().includes(q)) {
        continue;
      }
      const existing = map.get(t.album);
      if (existing) {
        existing.tracks.push(t);
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(t.album, {
          name: t.album,
          artist: t.artist,
          artworkUrl: t.artworkUrl,
          dominantColor: t.dominantColor,
          tracks: [t],
          year: t.year,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [tracks, searchQuery]);

  const artists = useMemo(() => {
    const map = new Map<
      string,
      { name: string; artworkUrl?: string; dominantColor: string; tracks: TrackRecord[]; albums: Set<string> }
    >();
    const q = searchQuery.trim().toLowerCase();
    for (const t of tracks) {
      if (q && !t.artist.toLowerCase().includes(q) && !t.title.toLowerCase().includes(q)) {
        continue;
      }
      const existing = map.get(t.artist);
      if (existing) {
        existing.tracks.push(t);
        existing.albums.add(t.album);
        if (!existing.artworkUrl && t.artworkUrl) existing.artworkUrl = t.artworkUrl;
      } else {
        map.set(t.artist, {
          name: t.artist,
          artworkUrl: t.artworkUrl,
          dominantColor: t.dominantColor,
          tracks: [t],
          albums: new Set([t.album]),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [tracks, searchQuery]);

  const renderTrackList = (
    list: TrackRecord[],
    options?: { playlistId?: string; emptyHeading?: string; emptySub?: string }
  ) => {
    if (list.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-16 text-center">
          <h3 className="font-display text-xl font-semibold text-ev-text">
            {options?.emptyHeading || 'No tracks found'}
          </h3>
          <p className="mt-2 max-w-md text-sm text-ev-muted">
            {options?.emptySub ||
              'Import MP3, WAV, M4A, OGG, or FLAC audio files from your device to store them offline in EchoVault.'}
          </p>
          <button
            type="button"
            onClick={onTriggerImportAudio}
            className="mt-6 flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
          >
            <Upload className="h-4 w-4" />
            Import Local Audio
          </button>
        </div>
      );
    }

    return (
      <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface transition-colors duration-200">
        {list.map((track, idx) => {
          const isCurrent = track.id === currentTrackId;
          const lyric = lyricsMap[track.id];
          const menuOpen = openMenu?.track.id === track.id;

          return (
            <div
              key={track.id}
              onClick={() => onPlayTrack(track, list)}
              className={`group relative flex min-h-[68px] cursor-pointer items-center gap-3.5 px-4 py-2.5 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                isCurrent ? 'bg-ev-accent/12' : 'hover:bg-ev-hover'
              }`}
            >
              {/* Index / Clear Touch-Friendly Active Indicator */}
              <div className="hidden w-7 shrink-0 items-center justify-center sm:flex">
                {isCurrent ? (
                  <>
                    <span
                      className={`ev-eq group-hover:hidden ${isPlaying ? 'ev-eq--playing' : 'ev-eq--paused'}`}
                      aria-label={isPlaying ? 'Playing' : 'Paused'}
                    >
                      <span className="ev-eq-bar" />
                      <span className="ev-eq-bar" />
                      <span className="ev-eq-bar" />
                    </span>
                    {isPlaying ? (
                      <Pause className="hidden h-4 w-4 text-ev-accent fill-current group-hover:block" aria-label="Pause" />
                    ) : (
                      <Play className="hidden h-4 w-4 text-ev-accent fill-current ml-0.5 group-hover:block" aria-label="Play" />
                    )}
                  </>
                ) : (
                  <>
                    <span className="font-mono-tabular text-xs text-ev-muted group-hover:hidden">
                      {(idx + 1).toString().padStart(2, '0')}
                    </span>
                    <Play className="hidden h-4 w-4 text-ev-text fill-current group-hover:block" />
                  </>
                )}
              </div>

              {/* Artwork with touch-visible active state ring & badge */}
              <div
                className={`relative h-12 w-12 shrink-0 rounded-xl ${
                  isCurrent ? 'ring-2 ring-ev-accent/80 ring-offset-1 ring-offset-ev-surface' : ''
                }`}
              >
                <ArtworkTile
                  src={track.artworkUrl}
                  alt={`${track.album} cover art`}
                  dominantColor={track.dominantColor}
                  iconSize="sm"
                  className="h-12 w-12 rounded-xl shadow-sm"
                />
                {isCurrent && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 sm:hidden">
                    {isPlaying ? (
                      <Pause className="h-4 w-4 text-ev-accent fill-current" />
                    ) : (
                      <Play className="h-4 w-4 text-ev-accent fill-current ml-0.5" />
                    )}
                  </div>
                )}
              </div>

              {/* Title + Artist/Album metadata */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`truncate text-[15px] font-medium ${
                      isCurrent ? 'text-ev-accent' : 'text-ev-text'
                    }`}
                  >
                    {track.title}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                  {isCurrent && (
                    <>
                      <span className="font-medium text-ev-accent">
                        {isPlaying ? 'Playing' : 'Paused'}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="truncate max-w-[180px]">{track.artist}</span>
                  <span aria-hidden="true">·</span>
                  <span className="hidden truncate max-w-[180px] sm:inline">{track.album}</span>
                  <span className="hidden sm:inline" aria-hidden="true">·</span>
                  <span>{track.format}</span>
                  {lyric && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-ev-accent">
                        {lyric.syncMode === 'word'
                          ? 'Word lyrics'
                          : lyric.syncMode === 'line'
                            ? 'Synced lyrics'
                            : 'Lyrics'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Duration & Touch Actions */}
              <div
                className="flex shrink-0 items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="font-mono-tabular mr-2 hidden text-xs text-ev-muted md:inline">
                  {formatTime(track.duration)}
                </span>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.84 }}
                  onClick={() => onToggleFavorite(track.id)}
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
                  aria-label={track.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                >
                  <motion.span
                    key={track.isFavorite ? 'fav' : 'unfav'}
                    initial={track.isFavorite ? { scale: 0.7 } : false}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                    className="flex items-center justify-center"
                  >
                    <Heart
                      className={`h-4 w-4 transition-colors ${
                        track.isFavorite ? 'fill-ev-accent text-ev-accent' : ''
                      }`}
                    />
                  </motion.span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.86 }}
                  onClick={() => onDownloadTrack(track)}
                  className="hidden h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent sm:flex"
                  aria-label={`Download ${track.title}`}
                  title={`Download song (.${track.format.toLowerCase()})`}
                >
                  <Download className="h-4 w-4" />
                </motion.button>

                <button
                  type="button"
                  onClick={(e) => {
                    if (menuOpen) {
                      setOpenMenu(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const menuWidth = 246;
                    const estimatedHeight = 380 + Math.min(playlists.length, 4) * 38;
                    const spaceBelow = window.innerHeight - rect.bottom - 90;
                    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
                    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
                    const top = openUp
                      ? Math.max(12, rect.top - 8)
                      : Math.min(window.innerHeight - 12, rect.bottom + 6);
                    setOpenMenu({
                      track,
                      top,
                      left,
                      openUp,
                      playlistId: options?.playlistId,
                    });
                  }}
                  className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                    menuOpen
                      ? 'bg-ev-hover text-ev-text'
                      : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                  }`}
                  aria-label="Track options"
                  aria-expanded={menuOpen}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}

        {/* Viewport-aware Context Menu portaled to document.body so it always renders above all UI */}
        {typeof document !== 'undefined' &&
          createPortal(
            <AnimatePresence>
              {openMenu && (
                <React.Fragment key={openMenu.track.id}>
                  <div
                    className="fixed inset-0 z-[90]"
                    onClick={() => setOpenMenu(null)}
                    aria-hidden="true"
                  />
                  <motion.div
                    ref={menuRef}
                    role="menu"
                    initial={{
                      opacity: 0,
                      scale: 0.94,
                      y: openMenu.openUp ? 'calc(-100% + 6px)' : -6,
                    }}
                    animate={{
                      opacity: 1,
                      scale: 1,
                      y: openMenu.openUp ? '-100%' : 0,
                    }}
                    exit={{
                      opacity: 0,
                      scale: 0.95,
                      y: openMenu.openUp ? 'calc(-100% + 4px)' : -4,
                    }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    style={{
                      top: openMenu.top,
                      left: openMenu.left,
                      transformOrigin: openMenu.openUp ? 'bottom right' : 'top right',
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="ev-scroll fixed z-[100] max-h-[68vh] w-[246px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 shadow-2xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onAddToQueue(openMenu.track, true);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <ListPlus className="h-4 w-4 text-ev-accent" />
                      Play Next
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onAddToQueue(openMenu.track, false);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Plus className="h-4 w-4 text-ev-muted" />
                      Add to Queue
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onDownloadTrack(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Download className="h-4 w-4 text-ev-accent" />
                      Download Song (.{openMenu.track.format.toUpperCase()})
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onAttachLyrics(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <FileText className="h-4 w-4 text-ev-muted" />
                      Import Lyrics (.ttml / .lrc / .txt)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onFetchOnlineLyricsForTrack(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Globe className="h-4 w-4 text-ev-accent" />
                      Fetch Online Lyrics
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onOpenSyncEditorForTrack(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <FileText className="h-4 w-4 text-ev-accent" />
                      Sync Lyrics Studio
                    </button>

                    {lyricsMap[openMenu.track.id] && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          downloadLyricsFile(lyricsMap[openMenu.track.id], openMenu.track, 'lrc');
                          setOpenMenu(null);
                        }}
                        className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                      >
                        <Download className="h-4 w-4 text-ev-accent" />
                        Download Lyrics (.LRC)
                      </button>
                    )}

                    {playlists.length > 0 && (
                      <div className="my-1 border-t border-ev-border pt-1">
                        <div className="px-3 py-1 text-[11px] text-ev-muted">Add to Playlist</div>
                        {playlists.map((pl) => (
                          <button
                            key={pl.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onAddTrackToPlaylist(pl.id, openMenu.track.id);
                              setOpenMenu(null);
                            }}
                            className="flex min-h-[36px] w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs text-ev-text hover:bg-ev-hover"
                          >
                            <span className="truncate">{pl.name}</span>
                            {pl.trackIds.includes(openMenu.track.id) && (
                              <span className="text-[11px] text-ev-accent">Added</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="my-1 border-t border-ev-border pt-1">
                      {openMenu.playlistId ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onRemoveTrackFromPlaylist(openMenu.playlistId!, openMenu.track.id);
                            setOpenMenu(null);
                          }}
                          className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
                        >
                          <Trash2 className="h-4 w-4" />
                          Remove from Playlist
                        </button>
                      ) : (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onDeleteTrack(openMenu.track.id);
                            setOpenMenu(null);
                          }}
                          className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
                        >
                          <Trash2 className="h-4 w-4" />
                          Move to Recycle Bin
                        </button>
                      )}
                    </div>
                  </motion.div>
                </React.Fragment>
              )}
            </AnimatePresence>,
            document.body
          )}
      </div>
    );
  };

  // --- ALBUMS DETAIL VIEW ---
  if (section === 'albums' && selectedAlbum) {
    const albumData = albums.find((a) => a.name === selectedAlbum);
    if (albumData) {
      const totalDur = albumData.tracks.reduce((sum, t) => sum + t.duration, 0);
      return (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => onSelectAlbum(null)}
            className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-ev-muted hover:text-ev-text"
          >
            <ArrowLeft className="h-4 w-4" />
            All Albums
          </button>

          <div
            className="relative overflow-hidden rounded-2xl border border-ev-border p-6 sm:p-8"
            style={{
              backgroundImage: `linear-gradient(135deg, ${albumData.dominantColor}2A 0%, var(--ev-surface) 68%)`,
            }}
          >
            <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
              <ArtworkTile
                src={albumData.artworkUrl}
                alt={albumData.name}
                dominantColor={albumData.dominantColor}
                iconSize="lg"
                className="h-44 w-44 shrink-0 rounded-2xl shadow-2xl sm:h-52 sm:w-52"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ev-accent">Album</p>
                <h2 className="font-display mt-1 text-3xl font-bold tracking-tight text-ev-text text-balance sm:text-4xl">
                  {albumData.name}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ev-muted">
                  <span className="font-medium text-ev-text">{albumData.artist}</span>
                  {albumData.year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{albumData.year}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {albumData.tracks.length} {albumData.tracks.length === 1 ? 'track' : 'tracks'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{formatTime(totalDur)}</span>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onPlayCollection(albumData.tracks, false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Play Album
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlayCollection(albumData.tracks, true)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-5 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover whitespace-nowrap"
                  >
                    <Shuffle className="h-4 w-4 text-ev-accent" />
                    Shuffle
                  </button>
                </div>
              </div>
            </div>
          </div>

          {renderTrackList(albumData.tracks)}
        </div>
      );
    }
  }

  // --- ALBUMS GRID VIEW ---
  if (section === 'albums') {
    return (
      <div className="space-y-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
              Albums
            </h1>
            <p className="mt-1 text-sm text-ev-muted tabular-nums">
              {albums.length} offline {albums.length === 1 ? 'album' : 'albums'}
            </p>
          </div>
        </div>

        {albums.length === 0 ? (
          renderTrackList([])
        ) : (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 xl:grid-cols-4">
            {albums.map((album, idx) => (
              <motion.button
                key={album.name}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.24,
                  delay: Math.min(idx, 12) * 0.025,
                  ease: [0.22, 1, 0.36, 1],
                }}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => onSelectAlbum(album.name)}
                className="group flex flex-col rounded-2xl border border-ev-border bg-ev-surface p-3.5 text-left transition-colors hover:border-ev-accent/25 hover:bg-ev-elevated hover:shadow-lg"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-xl">
                  <ArtworkTile
                    src={album.artworkUrl}
                    alt={album.name}
                    title={album.name}
                    dominantColor={album.dominantColor}
                    iconSize="lg"
                    className="h-full w-full group-hover:scale-[1.03] transition-transform duration-300"
                  />
                </div>
                <div className="mt-3 min-w-0">
                  <div className="truncate font-display text-base font-semibold text-ev-text">
                    {album.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ev-muted">
                    <span className="truncate">{album.artist}</span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 tabular-nums">{album.tracks.length}</span>
                  </div>
                </div>
              </motion.button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- ARTISTS DETAIL / GRID VIEW ---
  if (section === 'artists') {
    if (selectedArtist) {
      const artistData = artists.find((a) => a.name === selectedArtist);
      if (artistData) {
        return (
          <div className="space-y-6">
            <button
              type="button"
              onClick={() => onSelectArtist(null)}
              className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-ev-muted hover:text-ev-text"
            >
              <ArrowLeft className="h-4 w-4" />
              All Artists
            </button>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-ev-border bg-ev-surface p-6">
              <div className="flex items-center gap-5">
                <ArtworkTile
                  src={artistData.artworkUrl}
                  alt={artistData.name}
                  dominantColor={artistData.dominantColor}
                  iconSize="md"
                  className="h-20 w-20 shrink-0 rounded-full"
                />
                <div>
                  <p className="text-xs font-medium text-ev-accent">Artist</p>
                  <h2 className="font-display text-2xl font-bold text-ev-text sm:text-3xl">
                    {artistData.name}
                  </h2>
                  <p className="mt-1 text-sm text-ev-muted tabular-nums">
                    {artistData.tracks.length} {artistData.tracks.length === 1 ? 'song' : 'songs'} ·{' '}
                    {artistData.albums.size} {artistData.albums.size === 1 ? 'album' : 'albums'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onPlayCollection(artistData.tracks, false)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
              >
                <Play className="h-4 w-4 fill-current" />
                Play All
              </button>
            </div>

            {renderTrackList(artistData.tracks)}
          </div>
        );
      }
    }

    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
            Artists
          </h1>
          <p className="mt-1 text-sm text-ev-muted tabular-nums">
            {artists.length} offline {artists.length === 1 ? 'artist' : 'artists'}
          </p>
        </div>

        {artists.length === 0 ? (
          renderTrackList([])
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {artists.map((artist, idx) => (
              <motion.button
                key={artist.name}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.22,
                  delay: Math.min(idx, 12) * 0.025,
                  ease: [0.22, 1, 0.36, 1],
                }}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => onSelectArtist(artist.name)}
                className="flex items-center gap-4 rounded-2xl border border-ev-border bg-ev-surface p-4 text-left transition-colors hover:border-ev-accent/25 hover:bg-ev-elevated hover:shadow-md"
              >
                <ArtworkTile
                  src={artist.artworkUrl}
                  alt={artist.name}
                  dominantColor={artist.dominantColor}
                  iconSize="md"
                  className="h-16 w-16 shrink-0 rounded-full"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-base font-semibold text-ev-text">
                    {artist.name}
                  </div>
                  <div className="mt-1 text-xs text-ev-muted tabular-nums">
                    {artist.tracks.length} {artist.tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
                    {artist.albums.size} {artist.albums.size === 1 ? 'album' : 'albums'}
                  </div>
                </div>
              </motion.button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // --- PLAYLISTS VIEW ---
  if (section === 'playlists') {
    const activePlaylist = selectedPlaylistId
      ? playlists.find((p) => p.id === selectedPlaylistId) || null
      : null;

    if (activePlaylist) {
      const playlistTracks = activePlaylist.trackIds
        .map((id) => tracks.find((t) => t.id === id))
        .filter((t): t is TrackRecord => Boolean(t));

      return (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => onSelectPlaylist(null)}
            className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-ev-muted hover:text-ev-text"
          >
            <ArrowLeft className="h-4 w-4" />
            All Playlists
          </button>

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-ev-border bg-ev-surface p-6">
            <div className="flex items-center gap-5">
              <ArtworkTile
                src={playlistTracks[0]?.artworkUrl}
                alt={activePlaylist.name}
                dominantColor={playlistTracks[0]?.dominantColor || '#E8A44C'}
                iconSize="md"
                className="h-24 w-24 shrink-0 rounded-2xl"
              />
              <div>
                <p className="text-xs font-medium text-ev-accent">Offline Playlist</p>
                <h2 className="font-display mt-1 text-2xl font-bold text-ev-text sm:text-3xl">
                  {activePlaylist.name}
                </h2>
                {activePlaylist.description && (
                  <p className="mt-1 text-sm text-ev-muted">{activePlaylist.description}</p>
                )}
                <p className="mt-1.5 text-xs text-ev-muted tabular-nums">
                  {playlistTracks.length} {playlistTracks.length === 1 ? 'track' : 'tracks'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {playlistTracks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => onPlayCollection(playlistTracks, false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Play
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlayCollection(playlistTracks, true)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Shuffle className="h-4 w-4 text-ev-accent" />
                    Shuffle
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  onDeletePlaylist(activePlaylist.id);
                  onSelectPlaylist(null);
                }}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-ev-border text-ev-muted hover:border-red-400/30 hover:bg-red-500/10 hover:text-red-400"
                aria-label="Delete playlist"
                title="Delete playlist"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {renderTrackList(playlistTracks, {
            playlistId: activePlaylist.id,
            emptyHeading: 'This playlist is empty',
            emptySub: 'Open the options menu on any song in your library to add tracks to this playlist.',
          })}
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
              Playlists
            </h1>
            <p className="mt-1 text-sm text-ev-muted tabular-nums">
              {playlists.length} offline {playlists.length === 1 ? 'playlist' : 'playlists'}
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newPlaylistTitle.trim()) return;
              onCreatePlaylist(newPlaylistTitle.trim());
              setNewPlaylistTitle('');
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newPlaylistTitle}
              onChange={(e) => setNewPlaylistTitle(e.target.value)}
              placeholder="New playlist title..."
              className="min-h-[44px] w-48 rounded-xl border border-ev-border bg-ev-surface px-3.5 text-sm text-ev-text placeholder:text-ev-muted/65 focus:border-ev-accent focus:outline-none sm:w-56"
            />
            <button
              type="submit"
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
            >
              <FolderPlus className="h-4 w-4" />
              Create
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {playlists.map((pl, idx) => {
            const firstTrack = tracks.find((t) => t.id === pl.trackIds[0]);
            return (
              <motion.button
                key={pl.id}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.22,
                  delay: Math.min(idx, 12) * 0.025,
                  ease: [0.22, 1, 0.36, 1],
                }}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => onSelectPlaylist(pl.id)}
                className="group flex items-center gap-4 rounded-2xl border border-ev-border bg-ev-surface p-4 text-left transition-colors hover:border-ev-accent/25 hover:bg-ev-elevated hover:shadow-md"
              >
                <ArtworkTile
                  src={firstTrack?.artworkUrl}
                  alt={pl.name}
                  dominantColor={firstTrack?.dominantColor || '#E8A44C'}
                  iconSize="md"
                  className="h-20 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-base font-semibold text-ev-text">
                    {pl.name}
                  </div>
                  {pl.description && (
                    <div className="mt-0.5 line-clamp-1 text-xs text-ev-muted">
                      {pl.description}
                    </div>
                  )}
                  <div className="mt-1.5 text-xs text-ev-muted tabular-nums">
                    {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'}
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </div>
    );
  }

  // --- RECYCLE BIN VIEW ---
  if (section === 'trash') {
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
                    <button
                      type="button"
                      onClick={() => onPermanentDeleteTrack(track.id)}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/20"
                      aria-label={`Delete ${track.title} forever`}
                      title="Delete permanently from offline storage"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Delete Forever</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // --- SONGS / RECENT / FAVORITES VIEW ---
  const heading =
    section === 'favorites'
      ? 'Favorites'
      : section === 'recent'
        ? 'Recently Added'
        : 'Songs';

  const totalSize = filteredAndSortedTracks.reduce((sum, t) => sum + t.fileSize, 0);
  const featuredTrack = filteredAndSortedTracks[0];

  const sortOptions: Array<{ key: SortKey; label: string }> = [
    { key: 'addedAt', label: 'Recent' },
    { key: 'title', label: 'Title' },
    { key: 'artist', label: 'Artist' },
    { key: 'album', label: 'Album' },
    { key: 'duration', label: 'Length' },
    { key: 'shuffle', label: 'Shuffle' },
  ];

  return (
    <div className="space-y-6">
      {/* Spotlight Hero Banner on main Songs view when tracks exist and not searching */}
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

      {/* Section Header + Sort Segmented Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-ev-text">
            {heading}
          </h2>
          <p className="mt-1 text-xs text-ev-muted tabular-nums">
            {filteredAndSortedTracks.length}{' '}
            {filteredAndSortedTracks.length === 1 ? 'track' : 'tracks'} · {formatBytes(totalSize)} stored offline
          </p>
        </div>

        {section !== 'recent' && (
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-ev-border bg-ev-surface p-1">
            {sortOptions.map((opt) => {
              const active = !showNotAvailableOnly && sortKey === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    if (showNotAvailableOnly) onToggleNotAvailable();
                    onChangeSort(opt.key);
                  }}
                  title={
                    opt.key === 'shuffle'
                      ? 'Shuffle song list (click again to reshuffle)'
                      : `Sort by ${opt.label}`
                  }
                  className={`relative flex min-h-[36px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'text-ev-text'
                      : 'text-ev-muted hover:text-ev-text'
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

            {section === 'songs' && (
              <button
                type="button"
                onClick={onToggleNotAvailable}
                className={`relative flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showNotAvailableOnly
                    ? 'text-amber-300'
                    : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                {showNotAvailableOnly && (
                  <motion.span
                    layoutId="library-sort-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-amber-500/15"
                    aria-hidden="true"
                  />
                )}
                <ListX className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">
                  Not Available{spotifyTotalCount > 0 ? ` (${missingSpotifyTracks.length})` : ''}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {section === 'songs' && showNotAvailableOnly ? (
        spotifyTotalCount === 0 ? (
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
        ) : (() => {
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
        })()
      ) : (
        renderTrackList(filteredAndSortedTracks, {
          emptyHeading:
            section === 'favorites'
              ? 'No favorite tracks yet'
              : searchQuery
                ? `No results for "${searchQuery}"`
                : 'Your offline vault is empty',
          emptySub:
            section === 'favorites'
              ? 'Tap the heart icon on any song to bookmark it for quick offline playback.'
              : 'Import local audio files to build your offline collection.',
        })
      )}
    </div>
  );
});
