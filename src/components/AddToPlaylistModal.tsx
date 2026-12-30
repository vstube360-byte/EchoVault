import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, ListMusic, Plus, X } from 'lucide-react';
import { PlaylistRecord, TrackRecord } from '../types/music';

interface AddToPlaylistModalProps {
  track: TrackRecord;
  playlists: PlaylistRecord[];
  onToggleTrackInPlaylist: (playlistId: string, trackId: string) => void;
  onCreatePlaylistWithTrack: (name: string, trackId: string) => void;
  onClose: () => void;
}

export const AddToPlaylistModal: React.FC<AddToPlaylistModalProps> = ({
  track,
  playlists,
  onToggleTrackInPlaylist,
  onCreatePlaylistWithTrack,
  onClose,
}) => {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sorted = [...playlists].sort((a, b) => b.updatedAt - a.updatedAt);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreatePlaylistWithTrack(trimmed, track.id);
    setNewName('');
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
      className="fixed inset-0 z-[9998] flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-to-playlist-title"
    >
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 14, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 420, damping: 36 }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-ev-border bg-ev-surface text-ev-text shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-ev-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id="add-to-playlist-title"
              className="font-display text-base font-semibold text-ev-text"
            >
              Add to Playlist
            </h2>
            <p className="mt-0.5 truncate text-xs text-ev-muted">
              {track.title} · {track.artist}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="flex items-center gap-2 border-b border-ev-border px-5 py-3">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name..."
            maxLength={80}
            className="min-h-[40px] flex-1 rounded-xl border border-ev-border bg-ev-elevated px-3 text-sm text-ev-text outline-none placeholder:text-ev-muted focus:border-ev-accent"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="flex min-h-[40px] items-center gap-1 rounded-xl bg-ev-accent px-3.5 text-xs font-semibold text-ev-on-accent hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Create
          </button>
        </form>

        <div className="ev-scroll flex-1 overflow-y-auto px-3 py-2">
          {sorted.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <ListMusic className="mb-2 h-6 w-6 text-ev-muted" />
              <p className="text-xs text-ev-muted">
                Create your first playlist above to save this song.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {sorted.map((pl) => {
                const included = pl.trackIds.includes(track.id);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => onToggleTrackInPlaylist(pl.id, track.id)}
                    className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      included ? 'bg-ev-accent/12' : 'hover:bg-ev-hover'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                        included
                          ? 'border-ev-accent bg-ev-accent text-ev-on-accent'
                          : 'border-ev-border text-ev-muted'
                      }`}
                    >
                      {included && <Check className="h-3.5 w-3.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-ev-text">{pl.name}</div>
                      <div className="text-[11px] text-ev-muted tabular-nums">
                        {pl.trackIds.length} {pl.trackIds.length === 1 ? 'song' : 'songs'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-ev-border bg-ev-sidebar px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-xl bg-ev-elevated px-4 text-xs font-semibold text-ev-text hover:bg-ev-hover"
          >
            Done
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
