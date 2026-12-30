import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, ImagePlus, Loader2, Pencil, RotateCcw, Trash2, Wand2, X } from 'lucide-react';
import { TrackRecord } from '../types/music';
import { extractDominantColorFromImage, optimizeArtworkBlob } from '../utils/audioMetadata';
import { renameTracksWithGemini } from '../utils/geminiClient';
import { recordGeminiRenameBatch } from '../utils/geminiRenameStats';
import { ArtworkTile } from './ArtworkTile';

export interface TrackMetadataUpdates {
  title: string;
  artist: string;
  album: string;
  genre?: string;
  year?: number;
  artworkUrl?: string | null;
  artworkBytes?: number;
  dominantColor?: string;
}

interface RenameTrackModalProps {
  track: TrackRecord;
  onSave: (trackId: string, updates: TrackMetadataUpdates) => Promise<void>;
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
  const [genre, setGenre] = useState(track.genre || '');
  const [year, setYear] = useState(track.year ? String(track.year) : '');
  const [artworkPreview, setArtworkPreview] = useState<string | undefined>(track.artworkUrl);
  const [artworkBytes, setArtworkBytes] = useState<number | undefined>(track.artworkBytes);
  const [artworkChanged, setArtworkChanged] = useState(false);
  const [dominantColor, setDominantColor] = useState(track.dominantColor);
  const [error, setError] = useState<string | null>(null);
  const [autoFormatNote, setAutoFormatNote] = useState<string | null>(null);
  const [beforeAutoFormat, setBeforeAutoFormat] = useState<{ title: string; artist: string } | null>(
    null
  );
  const [isAutoRenaming, setIsAutoRenaming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const artInputRef = useRef<HTMLInputElement>(null);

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

  const handleArtworkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose a JPEG, PNG, or WebP image file.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('Cover image must be under 15 MB.');
      return;
    }
    setError(null);
    try {
      const optimized = await optimizeArtworkBlob(file);
      setArtworkPreview(optimized.dataUrl);
      setArtworkBytes(optimized.byteLength);
      setArtworkChanged(true);
      const sampled = await extractDominantColorFromImage(optimized.dataUrl);
      if (sampled) setDominantColor(sampled);
    } catch {
      setError('Could not read the selected image.');
    }
  };

  const handleRemoveArtwork = () => {
    setArtworkPreview(undefined);
    setArtworkBytes(undefined);
    setArtworkChanged(true);
  };

  const handleAutoFormat = async () => {
    if (isAutoRenaming) return;
    setIsAutoRenaming(true);
    setError(null);
    try {
      const { results, usedGemini } = await renameTracksWithGemini([
        { title, artist, fileName: track.fileName },
      ]);
      const formatted = results[0];
      if (formatted?.usedGemini) {
        recordGeminiRenameBatch([
          {
            trackId: track.id,
            originalTitle: title,
            originalArtist: artist,
            finalTitle: formatted.title,
            finalArtist: formatted.artist,
            renamed: formatted.changed,
            usedGemini: true,
            source: 'manual',
          },
        ]);
      }
      if (!formatted || !formatted.changed) {
        setAutoFormatNote(
          usedGemini ? 'Gemini: title is already cleanly formatted.' : 'Title is already cleanly formatted.'
        );
        return;
      }
      setBeforeAutoFormat({ title, artist });
      setTitle(formatted.title);
      if (formatted.artist && formatted.artist !== artist) {
        setArtist(formatted.artist);
      }
      setAutoFormatNote(
        usedGemini
          ? 'Auto-renamed with Gemini.'
          : 'Formatted offline (clutter removed, versions kept).'
      );
    } finally {
      setIsAutoRenaming(false);
    }
  };

  const handleRevertAutoFormat = () => {
    if (!beforeAutoFormat) return;
    setTitle(beforeAutoFormat.title);
    setArtist(beforeAutoFormat.artist);
    setBeforeAutoFormat(null);
    setAutoFormatNote(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Song title cannot be empty.');
      titleInputRef.current?.focus();
      return;
    }

    let parsedYear: number | undefined;
    const trimmedYear = year.trim();
    if (trimmedYear) {
      const num = parseInt(trimmedYear, 10);
      if (Number.isNaN(num) || num < 1900 || num > 2100) {
        setError('Enter a valid 4-digit year (1900–2100).');
        return;
      }
      parsedYear = num;
    }

    setError(null);
    setIsSaving(true);
    try {
      await onSave(track.id, {
        title: trimmedTitle,
        artist: artist.trim() || 'Unknown Artist',
        album: album.trim() || 'Unknown Album',
        genre: genre.trim(),
        year: parsedYear,
        ...(artworkChanged
          ? {
              artworkUrl: artworkPreview ?? null,
              artworkBytes,
              dominantColor,
            }
          : {}),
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
              src={artworkPreview}
              alt={`${track.title} cover art`}
              dominantColor={dominantColor}
              iconSize="sm"
              className="h-14 w-14 shrink-0 rounded-xl shadow-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Pencil className="h-3.5 w-3.5 shrink-0 text-ev-accent" />
                <h2
                  id="rename-track-heading"
                  className="font-display text-lg font-bold tracking-tight text-ev-text"
                >
                  Edit Song Info
                </h2>
              </div>
              <p className="truncate text-xs text-ev-muted">
                {track.format} · Saved locally in your offline vault
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  ref={artInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleArtworkFile}
                />
                <button
                  type="button"
                  onClick={() => artInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-ev-border bg-ev-surface px-2.5 py-1 text-[11px] font-medium text-ev-text transition-colors hover:bg-ev-hover"
                >
                  <ImagePlus className="h-3 w-3 text-ev-accent" />
                  {artworkPreview ? 'Change Cover' : 'Add Cover'}
                </button>
                {artworkPreview && (
                  <button
                    type="button"
                    onClick={handleRemoveArtwork}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 px-2 py-1 text-[11px] font-medium text-red-400 transition-colors hover:bg-red-500/12"
                    aria-label="Remove cover art"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit song dialog"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="rename-song-title"
                className="block text-xs font-medium text-ev-muted"
              >
                Song Title
              </label>
              <button
                type="button"
                disabled={isAutoRenaming}
                onClick={() => void handleAutoFormat()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-ev-accent/35 bg-ev-accent/12 px-2 py-1 text-[11px] font-medium text-ev-accent transition-colors hover:bg-ev-accent/20 disabled:opacity-60"
                title="Rename with Gemini to clean tags like (TV size ver.) while keeping slowed, remix, and other versions"
              >
                {isAutoRenaming ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Wand2 className="h-3 w-3" />
                )}
                {isAutoRenaming ? 'Renaming…' : 'Auto Rename'}
              </button>
            </div>
            <input
              ref={titleInputRef}
              id="rename-song-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
                if (autoFormatNote) setAutoFormatNote(null);
              }}
              placeholder="Enter song title"
              maxLength={200}
              className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm font-medium text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
            />
            {autoFormatNote && (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-ev-muted">
                <span className="truncate">{autoFormatNote}</span>
                {beforeAutoFormat && (
                  <button
                    type="button"
                    onClick={handleRevertAutoFormat}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-ev-accent hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Revert
                  </button>
                )}
              </div>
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="rename-song-genre"
                className="mb-1.5 block text-xs font-medium text-ev-muted"
              >
                Genre
              </label>
              <input
                id="rename-song-genre"
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Optional (e.g. Indie, Pop)"
                maxLength={80}
                className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25"
              />
            </div>

            <div>
              <label
                htmlFor="rename-song-year"
                className="mb-1.5 block text-xs font-medium text-ev-muted"
              >
                Year
              </label>
              <input
                id="rename-song-year"
                type="text"
                inputMode="numeric"
                value={year}
                onChange={(e) => {
                  setYear(e.target.value.replace(/[^\d]/g, '').slice(0, 4));
                  if (error) setError(null);
                }}
                placeholder="Optional (e.g. 2024)"
                maxLength={4}
                className="w-full rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2.5 text-sm text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none focus:ring-2 focus:ring-ev-accent/25 tabular-nums"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs font-medium text-red-400" role="alert">
              {error}
            </p>
          )}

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
              {isSaving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};
