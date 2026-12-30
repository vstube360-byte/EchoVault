import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  GripVertical,
  ListMusic,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { LyricRecord, PlaylistRecord, TrackRecord } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { ArtworkTile } from '../ArtworkTile';
import { formatTotalDuration } from '../sidebar/EchoVaultMark';

interface PlaylistsViewProps {
  playlists: PlaylistRecord[];
  tracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  selectedPlaylistId: string | null;
  searchQuery: string;
  currentTrackId: string | null;
  isPlaying: boolean;
  onSelectPlaylist: (playlistId: string | null) => void;
  onCreatePlaylist: (name: string) => void;
  onRenamePlaylist: (playlistId: string, name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onToggleTrackInPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onReorderPlaylistTracks: (playlistId: string, fromIdx: number, toIdx: number) => void;
  onPlayTrack: (track: TrackRecord, contextQueue: TrackRecord[]) => void;
  onPlayCollection: (queue: TrackRecord[], shuffle?: boolean) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  tracks,
  lyricsMap,
  selectedPlaylistId,
  searchQuery,
  currentTrackId,
  isPlaying,
  onSelectPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onToggleTrackInPlaylist,
  onRemoveTrackFromPlaylist,
  onReorderPlaylistTracks,
  onPlayTrack,
  onPlayCollection,
}) => {
  const [newName, setNewName] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showAddSongs, setShowAddSongs] = useState(false);
  const [addSongQuery, setAddSongQuery] = useState('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  useEffect(() => {
    setEditingName(false);
    setConfirmDeleteId(null);
    setShowAddSongs(false);
    setAddSongQuery('');
  }, [selectedPlaylistId]);

  const trackById = useMemo(() => {
    const map = new Map<string, TrackRecord>();
    for (const t of tracks) map.set(t.id, t);
    return map;
  }, [tracks]);

  const selectedPlaylist = useMemo(
    () => (selectedPlaylistId ? playlists.find((p) => p.id === selectedPlaylistId) ?? null : null),
    [playlists, selectedPlaylistId]
  );

  const filteredPlaylists = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...playlists].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter((p) => p.name.toLowerCase().includes(q));
  }, [playlists, searchQuery]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewName('');
    setShowCreateForm(false);
  };

  if (selectedPlaylist) {
    const playlistTracks = selectedPlaylist.trackIds
      .map((id) => trackById.get(id))
      .filter((t): t is TrackRecord => Boolean(t));
    const totalSeconds = playlistTracks.reduce((sum, t) => sum + (t.duration || 0), 0);
    const coverArt = playlistTracks.find((t) => t.artworkUrl)?.artworkUrl;
    const coverColor = playlistTracks[0]?.dominantColor || '#4E7BFF';
    const memberSet = new Set(selectedPlaylist.trackIds);

    const pickerTracks = tracks.filter((t) => {
      const q = addSongQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
      );
    });

    const isConfirmingDelete = confirmDeleteId === selectedPlaylist.id;

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => {
            setEditingName(false);
            setConfirmDeleteId(null);
            setShowAddSongs(false);
            onSelectPlaylist(null);
          }}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Playlists
        </button>

        <div
          className="relative overflow-hidden rounded-2xl border border-ev-border p-6 sm:p-7"
          style={{
            backgroundImage: `linear-gradient(125deg, ${coverColor}26 0%, var(--ev-surface) 65%)`,
          }}
        >
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex min-w-0 items-center gap-5">
              <ArtworkTile
                src={coverArt}
                alt={selectedPlaylist.name}
                dominantColor={coverColor}
                iconSize="lg"
                className="h-24 w-24 shrink-0 rounded-2xl shadow-xl sm:h-28 sm:w-28"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ev-accent">Offline Playlist</p>
                {editingName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = renameDraft.trim();
                      if (trimmed) onRenamePlaylist(selectedPlaylist.id, trimmed);
                      setEditingName(false);
                    }}
                    className="mt-1 flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      autoFocus
                      maxLength={80}
                      className="min-h-[40px] rounded-xl border border-ev-border bg-ev-elevated px-3 text-base font-semibold text-ev-text outline-none focus:border-ev-accent"
                      aria-label="Playlist name"
                    />
                    <button
                      type="submit"
                      className="min-h-[38px] rounded-xl bg-ev-accent px-3.5 text-xs font-semibold text-ev-on-accent hover:opacity-90"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      className="min-h-[38px] rounded-xl border border-ev-border px-3 text-xs text-ev-muted hover:text-ev-text"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <h1 className="font-display mt-1 truncate text-2xl font-bold tracking-tight text-ev-text sm:text-3xl">
                    {selectedPlaylist.name}
                  </h1>
                )}
                <p className="mt-1 text-sm text-ev-muted tabular-nums">
                  {playlistTracks.length} {playlistTracks.length === 1 ? 'song' : 'songs'}
                  {playlistTracks.length > 0 ? ` · ${formatTotalDuration(totalSeconds)}` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={playlistTracks.length === 0}
                onClick={() => onPlayCollection(playlistTracks, false)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                <Play className="h-4 w-4 fill-current" />
                Play
              </button>
              <button
                type="button"
                disabled={playlistTracks.length === 0}
                onClick={() => onPlayCollection(playlistTracks, true)}
                className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2.5 text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-40 whitespace-nowrap"
              >
                <Shuffle className="h-4 w-4 text-ev-accent" />
                Shuffle
              </button>
              <button
                type="button"
                onClick={() => setShowAddSongs((v) => !v)}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2.5 text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
              >
                <Plus className="h-4 w-4 text-ev-accent" />
                Add Songs
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenameDraft(selectedPlaylist.name);
                  setEditingName(true);
                }}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-ev-border bg-ev-elevated text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
                aria-label="Rename playlist"
                title="Rename playlist"
              >
                <Pencil className="h-4 w-4" />
              </button>
              {isConfirmingDelete ? (
                <div className="flex items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/[0.1] px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onDeletePlaylist(selectedPlaylist.id);
                      setConfirmDeleteId(null);
                      onSelectPlaylist(null);
                    }}
                    className="min-h-[32px] rounded-lg bg-red-500 px-2.5 text-xs font-semibold text-white hover:bg-red-600"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="min-h-[32px] rounded-lg border border-ev-border px-2 text-xs text-ev-muted hover:text-ev-text"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(selectedPlaylist.id)}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-ev-border bg-ev-elevated text-ev-muted transition-colors hover:bg-red-500/15 hover:text-red-400"
                  aria-label="Delete playlist"
                  title="Delete playlist"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {showAddSongs && (
          <div className="rounded-2xl border border-ev-border bg-ev-surface p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ev-text">Add songs from your library</h3>
              <button
                type="button"
                onClick={() => setShowAddSongs(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                aria-label="Close song picker"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ev-muted" />
              <input
                type="text"
                value={addSongQuery}
                onChange={(e) => setAddSongQuery(e.target.value)}
                placeholder="Filter songs by title, artist, or album..."
                className="min-h-[40px] w-full rounded-xl border border-ev-border bg-ev-elevated pl-9 pr-3 text-sm text-ev-text outline-none placeholder:text-ev-muted focus:border-ev-accent"
              />
            </div>
            <div className="ev-scroll max-h-64 divide-y divide-ev-border overflow-y-auto rounded-xl border border-ev-border">
              {pickerTracks.length === 0 ? (
                <p className="p-4 text-center text-xs text-ev-muted">No matching songs in library.</p>
              ) : (
                pickerTracks.map((t) => {
                  const inPlaylist = memberSet.has(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onToggleTrackInPlaylist(selectedPlaylist.id, t.id)}
                      className="flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-ev-hover"
                    >
                      <ArtworkTile
                        src={t.artworkUrl}
                        alt={t.title}
                        dominantColor={t.dominantColor}
                        iconSize="sm"
                        className="h-9 w-9 shrink-0 rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-ev-text">{t.title}</div>
                        <div className="truncate text-[11px] text-ev-muted">{t.artist}</div>
                      </div>
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                          inPlaylist
                            ? 'border-ev-accent bg-ev-accent text-ev-on-accent'
                            : 'border-ev-border text-ev-muted'
                        }`}
                      >
                        {inPlaylist ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {playlistTracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-14 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
              <ListMusic className="h-5 w-5 text-ev-accent" />
            </div>
            <h3 className="font-display text-lg font-semibold text-ev-text">
              This playlist is empty
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-ev-muted">
              Add songs from your offline library using the button above or the menu on any song.
            </p>
            <button
              type="button"
              onClick={() => setShowAddSongs(true)}
              className="mt-5 flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              Add Songs
            </button>
          </div>
        ) : (
          <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface">
            {playlistTracks.map((track, idx) => {
              const isCurrent = track.id === currentTrackId;
              const lyric = lyricsMap[track.id];
              const isDropHere = dropTargetIdx === idx && dragIdx !== null && dragIdx !== idx;
              return (
                <div
                  key={`${selectedPlaylist.id}_${track.id}`}
                  draggable
                  onDragStart={(e) => {
                    setDragIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    if (dragIdx === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetIdx !== idx) setDropTargetIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (dropTargetIdx === idx) setDropTargetIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx !== null && dragIdx !== idx) {
                      onReorderPlaylistTracks(selectedPlaylist.id, dragIdx, idx);
                    }
                    setDragIdx(null);
                    setDropTargetIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDropTargetIdx(null);
                  }}
                  onClick={() => onPlayTrack(track, playlistTracks)}
                  className={`ev-track-row group relative flex min-h-[68px] cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                    isCurrent ? 'bg-ev-accent/12' : 'hover:bg-ev-hover'
                  } ${dragIdx === idx ? 'opacity-50' : ''} ${
                    isDropHere ? 'border-t-2 border-t-ev-accent' : ''
                  }`}
                >
                  <div
                    className="hidden cursor-grab items-center text-ev-muted/60 active:cursor-grabbing sm:flex"
                    title="Drag to reorder"
                  >
                    <GripVertical className="h-4 w-4" />
                  </div>
                  <div className="hidden w-6 shrink-0 items-center justify-center sm:flex">
                    {isCurrent ? (
                      isPlaying ? (
                        <Pause className="h-4 w-4 fill-current text-ev-accent" />
                      ) : (
                        <Play className="ml-0.5 h-4 w-4 fill-current text-ev-accent" />
                      )
                    ) : (
                      <span className="font-mono-tabular text-xs text-ev-muted">
                        {(idx + 1).toString().padStart(2, '0')}
                      </span>
                    )}
                  </div>
                  <ArtworkTile
                    src={track.artworkUrl}
                    alt={track.title}
                    dominantColor={track.dominantColor}
                    iconSize="sm"
                    className="h-11 w-11 shrink-0 rounded-xl shadow-sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-[15px] font-medium ${
                        isCurrent ? 'text-ev-accent' : 'text-ev-text'
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                      <span className="truncate max-w-[180px]">{track.artist}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatTime(track.duration)}</span>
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
                  <div
                    className="flex shrink-0 items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => onReorderPlaylistTracks(selectedPlaylist.id, idx, idx - 1)}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-elevated hover:text-ev-text"
                        aria-label={`Move ${track.title} up`}
                        title="Move up"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {idx < playlistTracks.length - 1 && (
                      <button
                        type="button"
                        onClick={() => onReorderPlaylistTracks(selectedPlaylist.id, idx, idx + 1)}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-elevated hover:text-ev-text"
                        aria-label={`Move ${track.title} down`}
                        title="Move down"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveTrackFromPlaylist(selectedPlaylist.id, track.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted hover:bg-red-500/15 hover:text-red-400"
                      aria-label={`Remove ${track.title} from playlist`}
                      title="Remove from playlist"
                    >
                      <X className="h-4 w-4" />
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-ev-text">Playlists</h2>
          <p className="mt-1 text-xs text-ev-muted tabular-nums">
            {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'} saved offline
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          New Playlist
        </button>
      </div>

      {showCreateForm && (
        <form
          onSubmit={handleCreateSubmit}
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-ev-border bg-ev-surface p-4"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Playlist name (e.g., Late Night Drive)"
            autoFocus
            maxLength={80}
            className="min-h-[42px] min-w-[200px] flex-1 rounded-xl border border-ev-border bg-ev-elevated px-3.5 text-sm text-ev-text outline-none placeholder:text-ev-muted focus:border-ev-accent"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="min-h-[42px] rounded-xl bg-ev-accent px-5 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setShowCreateForm(false);
              setNewName('');
            }}
            className="min-h-[42px] rounded-xl border border-ev-border px-4 text-sm text-ev-muted hover:text-ev-text"
          >
            Cancel
          </button>
        </form>
      )}

      {filteredPlaylists.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
            <ListMusic className="h-5 w-5 text-ev-accent" />
          </div>
          <h3 className="font-display text-xl font-semibold text-ev-text">
            {searchQuery ? `No playlists matching "${searchQuery}"` : 'No custom playlists yet'}
          </h3>
          <p className="mt-2 max-w-md text-sm text-ev-muted">
            Create offline playlists to group your tracks for any mood or session.
          </p>
          {!searchQuery && (
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="mt-6 flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              Create Playlist
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {filteredPlaylists.map((playlist) => {
            const pTracks = playlist.trackIds
              .map((id) => trackById.get(id))
              .filter((t): t is TrackRecord => Boolean(t));
            const totalSec = pTracks.reduce((sum, t) => sum + (t.duration || 0), 0);
            const coverArt = pTracks.find((t) => t.artworkUrl)?.artworkUrl;
            const coverColor = pTracks[0]?.dominantColor || '#4E7BFF';
            const artSamples = pTracks
              .map((t) => t.artworkUrl)
              .filter((u): u is string => Boolean(u))
              .slice(0, 4);

            return (
              <div
                key={playlist.id}
                onClick={() => onSelectPlaylist(playlist.id)}
                className="group cursor-pointer rounded-2xl border border-ev-border bg-ev-surface p-3.5 transition-colors hover:bg-ev-hover"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-ev-elevated">
                  {artSamples.length >= 4 ? (
                    <div className="grid h-full w-full grid-cols-2 grid-rows-2">
                      {artSamples.map((src, i) => (
                        <img
                          key={i}
                          src={src}
                          alt=""
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ))}
                    </div>
                  ) : (
                    <ArtworkTile
                      src={coverArt}
                      alt={playlist.name}
                      dominantColor={coverColor}
                      iconSize="lg"
                      className="h-full w-full"
                    />
                  )}
                  {pTracks.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayCollection(pTracks, false);
                      }}
                      className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-ev-accent text-ev-on-accent opacity-0 shadow-lg transition-all group-hover:opacity-100"
                      aria-label={`Play ${playlist.name}`}
                    >
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </button>
                  )}
                </div>
                <div className="mt-3 min-w-0">
                  <div className="truncate text-sm font-semibold text-ev-text">{playlist.name}</div>
                  <div className="mt-0.5 text-xs text-ev-muted tabular-nums">
                    {pTracks.length} {pTracks.length === 1 ? 'song' : 'songs'}
                    {pTracks.length > 0 ? ` · ${formatTotalDuration(totalSec)}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
