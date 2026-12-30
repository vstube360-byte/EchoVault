import { useCallback } from 'react';
import type React from 'react';
import {
  LyricsSourceId,
  SpotifyLikedTrack,
  SpotifySyncMeta,
  TrackRecord,
} from '../types/music';
import {
  clearAllVaultData,
  deleteTrack,
  emptyRecycleBin,
  getAudioBlob,
  replaceSpotifyLikedTracks,
  restoreAllTrashedTracks,
  restoreTrack,
  saveTrackWithBlob,
  setMetaFlag,
  softDeleteTrack,
  updateTrack,
} from '../db/vaultDb';
import { createTrackFromFile } from '../utils/audioMetadata';
import { computeSpotifyVaultDiff, parseSpotifyExportFile } from '../utils/spotify';
import { resetPlaybackTimeStore } from '../utils/backgroundStore';
import { setMediaSessionPlaybackState } from '../utils/mediaSession';

interface UseLibraryActionsOptions {
  tracks: TrackRecord[];
  activeTracks: TrackRecord[];
  currentTrack: TrackRecord | null;
  currentIndex: number;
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
  setSpotifyTracks: React.Dispatch<React.SetStateAction<SpotifyLikedTrack[]>>;
  setSpotifyMeta: React.Dispatch<React.SetStateAction<SpotifySyncMeta | null>>;
  handleTogglePlay: () => Promise<void>;
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (
    text: string,
    tone?: 'info' | 'error',
    action?: { label: string; onAction: () => void }
  ) => void;
}

export function useLibraryActions({
  tracks,
  activeTracks,
  currentTrack,
  currentIndex,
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
  setSpotifyTracks,
  setSpotifyMeta,
  handleTogglePlay,
  refreshLibraryFromDb,
  showToast,
}: UseLibraryActionsOptions) {
  const handleImportSpotifyFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const parsed = parseSpotifyExportFile(raw, file.name);
        const meta: SpotifySyncMeta = {
          displayName: file.name,
          lastSyncedAt: Date.now(),
          totalCount: parsed.length,
          source: 'import',
        };
        await replaceSpotifyLikedTracks(parsed);
        await setMetaFlag('spotify_sync_meta', JSON.stringify(meta));
        setSpotifyTracks(parsed);
        setSpotifyMeta(meta);
        const diff = computeSpotifyVaultDiff(parsed, activeTracks);
        showToast(
          `Imported ${parsed.length} liked songs (${diff.missingTracks.length} not available locally).`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not parse liked songs file.';
        showToast(msg, 'error');
      }
    },
    [showToast, activeTracks, setSpotifyTracks, setSpotifyMeta]
  );

  const handleImportAudioFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      if (fileArray.length === 0) return;

      let importedCount = 0;

      for (const file of fileArray) {
        const isAudio =
          file.type.startsWith('audio/') ||
          /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(file.name);
        if (!isAudio) continue;

        try {
          const track = await createTrackFromFile(file);
          await saveTrackWithBlob(track, file);
          importedCount++;
        } catch (err) {
          console.error('Import audio error:', err);
        }
      }

      if (importedCount > 0) {
        const updatedTracks = await refreshLibraryFromDb();
        if (!currentTrack && updatedTracks.length > 0) {
          setQueue(updatedTracks);
          setCurrentIndex(0);
        }
        showToast(
          navigator.onLine
            ? `Saved ${importedCount} ${importedCount === 1 ? 'track' : 'tracks'} offline — searching lyrics automatically...`
            : `Saved ${importedCount} ${importedCount === 1 ? 'track' : 'tracks'} to your offline vault.`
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
      const ordered = shouldShuffle ? [...list].sort(() => Math.random() - 0.5) : [...list];
      setShuffle(shouldShuffle);
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      loadedTrackIdRef.current = null;
      setQueue(ordered);
      setCurrentIndex(0);
    },
    [loadedTrackIdRef, setCurrentIndex, setQueue, setShuffle, shouldAutoPlayRef, userPausedRef]
  );

  const handleToggleFavorite = useCallback(
    async (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      const updated: TrackRecord = { ...target, isFavorite: !target.isFavorite };
      await updateTrack(updated);
      setTracks((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setQueue((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
    },
    [tracks, setQueue, setTracks]
  );

  const handleRenameTrack = useCallback(
    async (
      trackId: string,
      updates: { title: string; artist: string; album: string }
    ) => {
      const target = tracksRef.current.find((t) => t.id === trackId);
      if (!target) return;
      const trimmedTitle = updates.title.trim();
      if (!trimmedTitle) return;
      const updated: TrackRecord = {
        ...target,
        title: trimmedTitle,
        artist: updates.artist.trim() || 'Unknown Artist',
        album: updates.album.trim() || 'Unknown Album',
      };
      await updateTrack(updated);
      setTracks((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setQueue((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setSyncEditorTrack((prev) => (prev?.id === trackId ? updated : prev));
      showToast(`Renamed to "${updated.title}".`);
    },
    [setQueue, setSyncEditorTrack, setTracks, showToast, tracksRef]
  );

  const handleAddToQueue = useCallback(
    (track: TrackRecord, playNext = false) => {
      setQueue((prev) => {
        if (prev.length === 0) {
          setCurrentIndex(0);
          return [track];
        }
        if (playNext) {
          const copy = [...prev];
          copy.splice(Math.max(0, currentIndex + 1), 0, track);
          return copy;
        }
        return [...prev, track];
      });
      showToast(
        playNext
          ? `"${track.title}" queued to play next.`
          : `"${track.title}" added to queue.`
      );
    },
    [currentIndex, setCurrentIndex, setQueue, showToast]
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
    handleImportSpotifyFile,
    handleImportAudioFiles,
    handlePlayTrack,
    handlePlayCollection,
    handleToggleFavorite,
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
