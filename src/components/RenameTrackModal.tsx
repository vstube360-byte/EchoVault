import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Pencil, X } from 'lucide-react';
import { TrackRecord } from '../types/music';
import { ArtworkTile } from './ArtworkTile';

interface RenameTrackModalProps {
  track: TrackRecord;
  onSave: (trackId: string, updates: { title: string; artist: string; album: string }) => Promise<void>;
  onClose: () => void;
}

export const RenameTrackModal: React.FC<RenameTrackModalProps> = ({
  track,
  onSave,
  onClose,
}) => {
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist);
  const [album, setAlbum] = useState(track.album);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = titleInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Song title cannot be empty.');
      titleInputRef.current?.focus();
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      await onSave(track.id, {
        title: trimmedTitle,
        artist: artist.trim() || 'Unknown Artist',
        album: album.trim() || 'Unknown Album',
      });
      onClose();
    } catch {
      setError('Could not save changes. Please try again.');
      setIsSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rename-track-heading"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-ev-border bg-ev-elevated p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <ArtworkTile
              src={track.artworkUrl}
              alt={`${track.title} cover art`}
              dominantColor={track.dominantColor}
              iconSize="sm"
              className="h-12 w-12 shrink-0 rounded-xl shadow-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Pencil className="h-3.5 w-3.5 shrink-0 text-ev-accent" />
                <h2
                  id="rename-track-heading"
                  className="font-display text-lg font-bold tracking-tight text-ev-text"
                >
                  Rename Song
                </h2>
              </div>
              <p className="truncate text-xs text-ev-muted">
                {track.format} · Updates immediately in your offline vault
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rename dialog"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="rename-song-title"
              className="mb-1.5 block text-xs font-medium text-ev-muted"
            >
              Song Title
            </label>
            <input
              ref={titleInputRef}
              id="rename-song-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter song title"
              maxLength={200}
              className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm font-medium text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
            />
            {error && (
              <p className="mt-1.5 text-xs font-medium text-red-400" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="rename-song-artist"
                className="mb-1.5 block text-xs font-medium text-ev-muted"
              >
                Artist
              </label>
              <input
                id="rename-song-artist"
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Unknown Artist"
                maxLength={160}
                className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
              />
            </div>

            <div>
              <label
                htmlFor="rename-song-album"
                className="mb-1.5 block text-xs font-medium text-ev-muted"
              >
                Album
              </label>
              <input
                id="rename-song-album"
                type="text"
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Unknown Album"
                maxLength={160}
                className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] cursor-pointer rounded-xl border border-ev-border px-4 py-2 text-sm font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Check className="h-4 w-4" />
              {isSaving ? 'Saving…' : 'Save Name'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};
