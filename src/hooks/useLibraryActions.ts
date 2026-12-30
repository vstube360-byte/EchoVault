import { useCallback } from 'react';
import type React from 'react';
import {
  LyricsSourceId,
  TrackRecord,
} from '../types/music';
import {
  clearAllVaultData,
  deleteTrack,
  emptyRecycleBin,
  getAudioBlob,
  restoreAllTrashedTracks,
  restoreTrack,
  saveTrackWithBlob,
  softDeleteTrack,
  updateTrack,
} from '../db/vaultDb';
import { createTrackFromFile } from '../utils/audioMetadata';
import { renameTracksWithGemini } from '../utils/geminiClient';
import { recordGeminiRenameBatch } from '../utils/geminiRenameStats';
import { resetPlaybackTimeStore } from '../utils/backgroundStore';
import { setMediaSessionPlaybackState } from '../utils/mediaSession';

interface UseLibraryActionsOptions {
  currentTrack: TrackRecord | null;
  tracksRef: React.MutableRefObject<TrackRecord[]>;
  queueRef: React.MutableRefObject<TrackRecord[]>;
  currentIndexRef: React.MutableRefObject<number>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  userPausedRef: React.MutableRefObject<boolean>;
  shouldAutoPlayRef: React.MutableRefObject<boolean>;
  loadedTrackIdRef: React.MutableRefObject<string | null>;
  autoLyricAttemptedRef: React.MutableRefObject<Set<string>>;
  waveAttemptedRef: React.MutableRefObject<Set<string>>;
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setQueue: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setCurrentIndex: React.Dispatch<React.SetStateAction<number>>;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
  setShuffle: React.Dispatch<React.SetStateAction<boolean>>;
  setSyncEditorTrack: React.Dispatch<React.SetStateAction<TrackRecord | null>>;
  setFailedSourcesByTrack: React.Dispatch<React.SetStateAction<Record<string, LyricsSourceId[]>>>;
  handleTogglePlay: () => Promise<void>;
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (
    text: string,
    tone?: 'info' | 'error',
    action?: { label: string; onAction: () => void }
  ) => void;
}

export function useLibraryActions({
  currentTrack,
  tracksRef,
  queueRef,
  currentIndexRef,
  audioRef,
  userPausedRef,
  shouldAutoPlayRef,
  loadedTrackIdRef,
  autoLyricAttemptedRef,
  waveAttemptedRef,
  setTracks,
  setQueue,
  setCurrentIndex,
  setIsPlaying,
  setDuration,
  setShuffle,
  setSyncEditorTrack,
  setFailedSourcesByTrack,
  handleTogglePlay,
  refreshLibraryFromDb,
  showToast,
}: UseLibraryActionsOptions) {
  const handleImportAudioFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      if (fileArray.length === 0) return;

      let importedCount = 0;
      const importedTracks: TrackRecord[] = [];

      for (const file of fileArray) {
        const isAudio =
          file.type.startsWith('audio/') ||
          /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(file.name);
        if (!isAudio) continue;

        try {
          const track = await createTrackFromFile(file);
          await saveTrackWithBlob(track, file);
          importedTracks.push(track);
          importedCount++;
        } catch (err) {
          console.error('Import audio error:', err);
        }
      }

      if (importedCount > 0) {
        // Save & display immediately so uploads always feel instant offline.
        const initialTracks = await refreshLibraryFromDb();
        if (!currentTrack && initialTracks.length > 0) {
          setQueue(initialTracks);
          setCurrentIndex(0);
        }

        // Automatically rename uploaded songs (Gemini in batches of 25, offline formatter fallback).
        let renamedCount = 0;
        let usedGemini = false;
        try {
          const renameRes = await renameTracksWithGemini(
            importedTracks.map((t) => ({
              title: t.title,
              artist: t.artist,
              fileName: t.fileName,
            }))
          );
          usedGemini = renameRes.usedGemini;
          const statsEntries: Parameters<typeof recordGeminiRenameBatch>[0] = [];
          for (let i = 0; i < importedTracks.length; i++) {
            const orig = importedTracks[i];
            const next = renameRes.results[i];
            if (!next) continue;
            if (next.usedGemini) {
              statsEntries.push({
                trackId: orig.id,
                originalTitle: orig.title,
                originalArtist: orig.artist,
                finalTitle: next.title,
                finalArtist: next.artist,
                renamed: next.changed,
                usedGemini: true,
                source: 'upload',
              });
            }
            if (!next.changed) continue;
            await updateTrack({
              ...orig,
              title: next.title,
              artist: next.artist,
            });
            renamedCount++;
          }
          if (statsEntries.length > 0) {
            recordGeminiRenameBatch(statsEntries);
          }
          if (renamedCount > 0) {
            await refreshLibraryFromDb();
          }
        } catch (err) {
          console.error('Auto rename on upload error:', err);
        }

        const renameNote =
          renamedCount > 0
            ? ` · auto-renamed ${renamedCount}${usedGemini ? ' with Gemini' : ''}`
            : '';

        showToast(
          navigator.onLine
            ? `Saved ${importedCount} ${importedCount === 1 ? 'track' : 'tracks'}${renameNote} — finding lyrics...`
            : `Saved ${importedCount} ${importedCount === 1 ? 'track' : 'tracks'}${renameNote} offline.`
        );
      } else {
        showToast('No supported audio files found (MP3, WAV, M4A, OGG, FLAC).', 'error');
      }
    },
    [refreshLibraryFromDb, currentTrack, setQueue, setCurrentIndex, showToast]
  );

  const handlePlayTrack = useCallback(
    (track: TrackRecord, contextQueue: TrackRecord[]) => {
      if (currentTrack?.id === track.id) {
        void handleTogglePlay();
        return;
      }
      const nextQueue = contextQueue.length > 0 ? contextQueue : [track];
      const idx = nextQueue.findIndex((t) => t.id === track.id);
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setQueue(nextQueue);
      setCurrentIndex(idx >= 0 ? idx : 0);
    },
    [currentTrack?.id, handleTogglePlay, setCurrentIndex, setQueue, shouldAutoPlayRef, userPausedRef]
  );

  const handlePlayCollection = useCallback(
    (list: TrackRecord[], shouldShuffle = false) => {
      if (list.length === 0) return;
      const ordered = [...list];
      if (shouldShuffle) {
        for (let i = ordered.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
        }
      }
      setShuffle(shouldShuffle);
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      if (ordered[0]?.id !== currentTrack?.id) {
        loadedTrackIdRef.current = null;
      }
      setQueue(ordered);
      setCurrentIndex(0);
    },
    [currentTrack?.id, loadedTrackIdRef, setCurrentIndex, setQueue, setShuffle, shouldAutoPlayRef, userPausedRef]
  );

  const handleRenameTrack = useCallback(
    async (
      trackId: string,
      updates: {
        title: string;
        artist: string;
        album: string;
        genre?: string;
        year?: number;
        artworkUrl?: string | null;
        artworkBytes?: number;
        dominantColor?: string;
      }
    ) => {
      const target = tracksRef.current.find((t) => t.id === trackId);
      if (!target) return;
      const trimmedTitle = updates.title.trim();
      if (!trimmedTitle) return;
      const nextArtworkUrl =
        updates.artworkUrl === null
          ? undefined
          : updates.artworkUrl !== undefined
            ? updates.artworkUrl
            : target.artworkUrl;
      const nextArtworkBytes =
        updates.artworkUrl === null
          ? undefined
          : updates.artworkBytes !== undefined
            ? updates.artworkBytes
            : target.artworkBytes;
      const updated: TrackRecord = {
        ...target,
        title: trimmedTitle,
        artist: updates.artist.trim() || 'Unknown Artist',
        album: updates.album.trim() || 'Unknown Album',
        genre: updates.genre !== undefined ? (updates.genre.trim() || undefined) : target.genre,
        year: updates.year !== undefined ? updates.year : target.year,
        artworkUrl: nextArtworkUrl,
        artworkBytes: nextArtworkBytes,
        dominantColor: updates.dominantColor || target.dominantColor,
      };
      await updateTrack(updated);
      setTracks((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setQueue((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setSyncEditorTrack((prev) => (prev?.id === trackId ? updated : prev));
      showToast(`Saved "${updated.title}".`);
    },
    [setQueue, setSyncEditorTrack, setTracks, showToast, tracksRef]
  );

  const handleAddToQueue = useCallback(
    (track: TrackRecord, playNext = false) => {
      const prev = queueRef.current;
      const activeIdx = currentIndexRef.current;
      if (prev.length === 0) {
        setQueue([track]);
        setCurrentIndex(0);
      } else if (playNext) {
        const copy = [...prev];
        copy.splice(Math.max(0, activeIdx + 1), 0, track);
        setQueue(copy);
      } else {
        setQueue([...prev, track]);
      }
      showToast(
        playNext
          ? `"${track.title}" queued to play next.`
          : `"${track.title}" added to queue.`
      );
    },
    [currentIndexRef, queueRef, setCurrentIndex, setQueue, showToast]
  );

  const removeTrackFromActiveQueue = useCallback(
    (trackId: string) => {
      const prevQueue = queueRef.current;
      const prevIndex = currentIndexRef.current;
      if (!prevQueue.some((t) => t.id === trackId)) return;

      const activeTrack =
        prevIndex >= 0 && prevIndex < prevQueue.length ? prevQueue[prevIndex] : null;
      const filtered = prevQueue.filter((t) => t.id !== trackId);

      setQueue(filtered);

      if (activeTrack?.id === trackId) {
        loadedTrackIdRef.current = null;
        if (filtered.length === 0) {
          userPausedRef.current = true;
          shouldAutoPlayRef.current = false;
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.removeAttribute('src');
            audioRef.current.load();
          }
          resetPlaybackTimeStore(0);
          setIsPlaying(false);
          setDuration(0);
          setCurrentIndex(-1);
          setMediaSessionPlaybackState('none');
        } else {
          setCurrentIndex(Math.min(Math.max(0, prevIndex), filtered.length - 1));
        }
      } else if (activeTrack) {
        const newIdx = filtered.findIndex((t) => t.id === activeTrack.id);
        setCurrentIndex(newIdx);
      }
    },
    [
      audioRef,
      currentIndexRef,
      loadedTrackIdRef,
      queueRef,
      setCurrentIndex,
      setDuration,
      setIsPlaying,
      setQueue,
      shouldAutoPlayRef,
      userPausedRef,
    ]
  );

  const handleRestoreTrack = useCallback(
    async (trackId: string) => {
      try {
        const target = tracksRef.current.find((t) => t.id === trackId);
        const restored = await restoreTrack(trackId);
        await refreshLibraryFromDb();
        if (restored) {
          showToast(
            target
              ? `Restored "${target.title}" to your library.`
              : 'Song restored from Recycle Bin.'
          );
        }
      } catch (err) {
        console.error('Restore track error:', err);
        showToast('Could not restore song from Recycle Bin.', 'error');
      }
    },
    [refreshLibraryFromDb, showToast, tracksRef]
  );

  const handleDeleteTrack = useCallback(
    async (trackId: string) => {
      try {
        const target = tracksRef.current.find((t) => t.id === trackId);
        const trashed = await softDeleteTrack(trackId);
        if (!trashed) {
          showToast('Track could not be moved to Recycle Bin.', 'error');
          return;
        }
        removeTrackFromActiveQueue(trackId);
        setSyncEditorTrack((prev) => (prev?.id === trackId ? null : prev));
        await refreshLibraryFromDb();
        showToast(
          target ? `Moved "${target.title}" to Recycle Bin.` : 'Moved song to Recycle Bin.',
          'info',
          {
            label: 'Undo',
            onAction: () => {
              void handleRestoreTrack(trackId);
            },
          }
        );
      } catch (err) {
        console.error('Soft delete track error:', err);
        showToast('Could not move song to Recycle Bin.', 'error');
      }
    },
    [
      handleRestoreTrack,
      refreshLibraryFromDb,
      removeTrackFromActiveQueue,
      setSyncEditorTrack,
      showToast,
      tracksRef,
    ]
  );

  const handlePermanentDeleteTrack = useCallback(
    async (trackId: string) => {
      try {
        const target = tracksRef.current.find((t) => t.id === trackId);
        await deleteTrack(trackId);
        removeTrackFromActiveQueue(trackId);
        autoLyricAttemptedRef.current.delete(trackId);
        waveAttemptedRef.current.delete(trackId);
        setFailedSourcesByTrack((prev) => {
          if (!(trackId in prev)) return prev;
          const next = { ...prev };
          delete next[trackId];
          return next;
        });
        await refreshLibraryFromDb();
        showToast(
          target
            ? `Permanently deleted "${target.title}".`
            : 'Track permanently deleted from offline storage.'
        );
      } catch (err) {
        console.error('Permanent delete track error:', err);
        showToast('Could not permanently delete song.', 'error');
      }
    },
    [
      autoLyricAttemptedRef,
      refreshLibraryFromDb,
      removeTrackFromActiveQueue,
      setFailedSourcesByTrack,
      showToast,
      tracksRef,
      waveAttemptedRef,
    ]
  );

  const handleRestoreAllTrashed = useCallback(async () => {
    try {
      const count = await restoreAllTrashedTracks();
      await refreshLibraryFromDb();
      if (count > 0) {
        showToast(`Restored ${count} ${count === 1 ? 'song' : 'songs'} from Recycle Bin.`);
      } else {
        showToast('Recycle Bin is already empty.');
      }
    } catch (err) {
      console.error('Restore all trashed error:', err);
      showToast('Could not restore songs from Recycle Bin.', 'error');
    }
  }, [refreshLibraryFromDb, showToast]);

  const handleEmptyRecycleBin = useCallback(async () => {
    try {
      const deletedIds = await emptyRecycleBin();
      for (const id of deletedIds) {
        removeTrackFromActiveQueue(id);
        autoLyricAttemptedRef.current.delete(id);
        waveAttemptedRef.current.delete(id);
      }
      if (deletedIds.length > 0) {
        setFailedSourcesByTrack((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const id of deletedIds) {
            if (id in next) {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      await refreshLibraryFromDb();
      if (deletedIds.length > 0) {
        showToast(
          `Permanently deleted ${deletedIds.length} ${deletedIds.length === 1 ? 'song' : 'songs'} from Recycle Bin.`
        );
      } else {
        showToast('Recycle Bin is already empty.');
      }
    } catch (err) {
      console.error('Empty recycle bin error:', err);
      showToast('Could not empty Recycle Bin.', 'error');
    }
  }, [
    autoLyricAttemptedRef,
    refreshLibraryFromDb,
    removeTrackFromActiveQueue,
    setFailedSourcesByTrack,
    showToast,
    waveAttemptedRef,
  ]);

  const handleDownloadTrack = useCallback(
    async (track: TrackRecord) => {
      try {
        const blob = await getAudioBlob(track.id);
        if (!blob) {
          showToast(`Audio file for "${track.title}" is not available in offline storage.`, 'error');
          return;
        }
        const fallbackExt =
          (track.format || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
        const safeBase =
          `${track.artist ? `${track.artist} - ` : ''}${track.title}`
            .replace(/[<>:"/\\|?*]+/g, '')
            .trim() || 'track';
        const fileName =
          track.fileName && track.fileName.trim().includes('.')
            ? track.fileName.trim()
            : `${safeBase}.${fallbackExt}`;

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.rel = 'noopener noreferrer';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        window.setTimeout(() => link.remove(), 4000);
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        showToast(`Downloading "${fileName}"...`);
      } catch (err) {
        console.error('Track download error:', err);
        showToast('Could not download audio file.', 'error');
      }
    },
    [showToast]
  );

  const handleClearAllVault = useCallback(async () => {
    userPausedRef.current = true;
    shouldAutoPlayRef.current = false;
    loadedTrackIdRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
    }
    setIsPlaying(false);
    setQueue([]);
    setCurrentIndex(-1);
    await clearAllVaultData();
    await refreshLibraryFromDb();
    showToast('Offline vault cleared.');
  }, [audioRef, loadedTrackIdRef, refreshLibraryFromDb, setCurrentIndex, setIsPlaying, setQueue, shouldAutoPlayRef, showToast, userPausedRef]);

  const handleRequestPersistence = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      const granted = await navigator.storage.persist();
      await refreshLibraryFromDb();
      return granted;
    }
    return false;
  }, [refreshLibraryFromDb]);

  return {
    handleImportAudioFiles,
    handlePlayTrack,
    handlePlayCollection,
    handleRenameTrack,
    handleAddToQueue,
    handleRestoreTrack,
    handleDeleteTrack,
    handlePermanentDeleteTrack,
    handleRestoreAllTrashed,
    handleEmptyRecycleBin,
    handleDownloadTrack,
    handleClearAllVault,
    handleRequestPersistence,
  };
}
