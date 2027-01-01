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
  updateTrackIfExists,
} from '../db/vaultDb';
import { createTrackFromFile } from '../utils/audioMetadata';
import { renameTracksWithGemini } from '../utils/geminiClient';
import { recordGeminiRenameBatch } from '../utils/geminiRenameStats';
import { resetPlaybackTimeStore } from '../utils/backgroundStore';
import { cleanupMediaSessionArtwork, setMediaSessionPlaybackState } from '../utils/mediaSession';
import {
  cancelAllWorkerRequests,
  cancelWorkerRequestsForTracks,
} from '../workers/backgroundClient';
import type { BeatAnimationTrack, LyricRecord } from '../types/music';

interface UseLibraryActionsOptions {
  currentTrack: TrackRecord | null;
  tracksRef: React.MutableRefObject<TrackRecord[]>;
  queueRef: React.MutableRefObject<TrackRecord[]>;
  currentIndexRef: React.MutableRefObject<number>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  userPausedRef: React.MutableRefObject<boolean>;
  shouldAutoPlayRef: React.MutableRefObject<boolean>;
  loadedTrackIdRef: React.MutableRefObject<string | null>;
  activeObjectUrlRef?: React.MutableRefObject<string | null>;
  preloadedNextRef?: React.MutableRefObject<{ trackId: string; url: string } | null>;
  autoLyricAttemptedRef: React.MutableRefObject<Set<string>>;
  waveAttemptedRef: React.MutableRefObject<Set<string>>;
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setQueue: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setCurrentIndex: React.Dispatch<React.SetStateAction<number>>;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
  setShuffle: React.Dispatch<React.SetStateAction<boolean>>;
  setSyncEditorTrack: React.Dispatch<React.SetStateAction<TrackRecord | null>>;
  setRenameTrack?: React.Dispatch<React.SetStateAction<TrackRecord | null>>;
  setLyricsMap?: React.Dispatch<React.SetStateAction<Record<string, LyricRecord>>>;
  setWaveReadyIds?: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setCurrentWaveAnimation?: React.Dispatch<React.SetStateAction<BeatAnimationTrack | null>>;
  setNowPlayingOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  setFullscreenLyricsOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  setVisualizerOpen?: React.Dispatch<React.SetStateAction<boolean>>;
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
  activeObjectUrlRef,
  preloadedNextRef,
  autoLyricAttemptedRef,
  waveAttemptedRef,
  setTracks,
  setQueue,
  setCurrentIndex,
  setIsPlaying,
  setDuration,
  setShuffle,
  setSyncEditorTrack,
  setRenameTrack,
  setLyricsMap,
  setWaveReadyIds,
  setCurrentWaveAnimation,
  setNowPlayingOpen,
  setFullscreenLyricsOpen,
  setVisualizerOpen,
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
            const didUpdate = await updateTrackIfExists({
              ...orig,
              title: next.title,
              artist: next.artist,
            });
            if (didUpdate) {
              renamedCount++;
            }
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
      const didUpdate = await updateTrackIfExists(updated);
      if (!didUpdate) {
        showToast('That song is no longer in your library.', 'error');
        return;
      }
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

  const releaseTrackObjectUrls = useCallback(
    (trackIds: Set<string>, unloadActive: boolean) => {
      if (preloadedNextRef?.current && trackIds.has(preloadedNextRef.current.trackId)) {
        if (preloadedNextRef.current.url !== activeObjectUrlRef?.current) {
          URL.revokeObjectURL(preloadedNextRef.current.url);
        }
        preloadedNextRef.current = null;
      }
      if (unloadActive && activeObjectUrlRef?.current) {
        const url = activeObjectUrlRef.current;
        activeObjectUrlRef.current = null;
        URL.revokeObjectURL(url);
      }
    },
    [activeObjectUrlRef, preloadedNextRef]
  );

  const removeTrackFromActiveQueue = useCallback(
    (trackId: string) => {
      const prevQueue = queueRef.current;
      const prevIndex = currentIndexRef.current;
      const idSet = new Set([trackId]);
      const activeTrack =
        prevIndex >= 0 && prevIndex < prevQueue.length ? prevQueue[prevIndex] : null;
      const isActive = activeTrack?.id === trackId || loadedTrackIdRef.current === trackId;

      if (!prevQueue.some((t) => t.id === trackId)) {
        releaseTrackObjectUrls(idSet, isActive);
        return;
      }

      const filtered = prevQueue.filter((t) => t.id !== trackId);

      setQueue(filtered);

      if (isActive) {
        loadedTrackIdRef.current = null;
        setCurrentWaveAnimation?.(null);
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.removeAttribute('src');
          audioRef.current.load();
        }
        releaseTrackObjectUrls(idSet, true);
        if (filtered.length === 0) {
          userPausedRef.current = true;
          shouldAutoPlayRef.current = false;
          resetPlaybackTimeStore(0);
          setIsPlaying(false);
          setDuration(0);
          setCurrentIndex(-1);
          setMediaSessionPlaybackState('none');
          cleanupMediaSessionArtwork();
          setNowPlayingOpen?.(false);
          setFullscreenLyricsOpen?.(false);
          setVisualizerOpen?.(false);
        } else {
          setCurrentIndex(Math.min(Math.max(0, prevIndex), filtered.length - 1));
        }
      } else {
        releaseTrackObjectUrls(idSet, false);
        if (activeTrack) {
          const newIdx = filtered.findIndex((t) => t.id === activeTrack.id);
          setCurrentIndex(newIdx);
        }
      }
    },
    [
      audioRef,
      currentIndexRef,
      loadedTrackIdRef,
      queueRef,
      releaseTrackObjectUrls,
      setCurrentIndex,
      setCurrentWaveAnimation,
      setDuration,
      setFullscreenLyricsOpen,
      setIsPlaying,
      setNowPlayingOpen,
      setQueue,
      setVisualizerOpen,
      shouldAutoPlayRef,
      userPausedRef,
    ]
  );

  const purgeTrackReferencesFromState = useCallback(
    (deletedIds: string[]) => {
      if (deletedIds.length === 0) return;
      const idSet = new Set(deletedIds);

      cancelWorkerRequestsForTracks(deletedIds);

      for (const id of deletedIds) {
        removeTrackFromActiveQueue(id);
        autoLyricAttemptedRef.current.delete(id);
        waveAttemptedRef.current.delete(id);
      }

      setSyncEditorTrack((prev) => (prev && idSet.has(prev.id) ? null : prev));
      setRenameTrack?.((prev) => (prev && idSet.has(prev.id) ? null : prev));

      setLyricsMap?.((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of deletedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setWaveReadyIds?.((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of deletedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setFailedSourcesByTrack((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of deletedIds) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [
      autoLyricAttemptedRef,
      removeTrackFromActiveQueue,
      setFailedSourcesByTrack,
      setLyricsMap,
      setRenameTrack,
      setSyncEditorTrack,
      setWaveReadyIds,
      waveAttemptedRef,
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
        cancelWorkerRequestsForTracks([trackId]);
        removeTrackFromActiveQueue(trackId);
        setSyncEditorTrack((prev) => (prev?.id === trackId ? null : prev));
        setRenameTrack?.((prev) => (prev?.id === trackId ? null : prev));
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
      setRenameTrack,
      setSyncEditorTrack,
      showToast,
      tracksRef,
    ]
  );

  const handlePermanentDeleteTrack = useCallback(
    async (trackId: string) => {
      try {
        const target = tracksRef.current.find((t) => t.id === trackId);
        // Wait for the IndexedDB transaction to fully commit before clearing refs and refreshing storage stats
        await deleteTrack(trackId);
        purgeTrackReferencesFromState([trackId]);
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
    [purgeTrackReferencesFromState, refreshLibraryFromDb, showToast, tracksRef]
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
      purgeTrackReferencesFromState(deletedIds);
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
  }, [purgeTrackReferencesFromState, refreshLibraryFromDb, showToast]);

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
    cancelAllWorkerRequests();
    userPausedRef.current = true;
    shouldAutoPlayRef.current = false;
    loadedTrackIdRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (activeObjectUrlRef?.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    if (preloadedNextRef?.current) {
      URL.revokeObjectURL(preloadedNextRef.current.url);
      preloadedNextRef.current = null;
    }
    await clearAllVaultData();
    resetPlaybackTimeStore(0);
    setIsPlaying(false);
    setDuration(0);
    setQueue([]);
    setCurrentIndex(-1);
    setMediaSessionPlaybackState('none');
    cleanupMediaSessionArtwork();
    setSyncEditorTrack(null);
    setRenameTrack?.(null);
    setLyricsMap?.({});
    setWaveReadyIds?.({});
    setCurrentWaveAnimation?.(null);
    setFailedSourcesByTrack({});
    autoLyricAttemptedRef.current.clear();
    waveAttemptedRef.current.clear();
    setNowPlayingOpen?.(false);
    setFullscreenLyricsOpen?.(false);
    setVisualizerOpen?.(false);
    await refreshLibraryFromDb();
    showToast('Offline vault cleared.');
  }, [
    activeObjectUrlRef,
    audioRef,
    autoLyricAttemptedRef,
    loadedTrackIdRef,
    preloadedNextRef,
    refreshLibraryFromDb,
    setCurrentIndex,
    setCurrentWaveAnimation,
    setDuration,
    setFailedSourcesByTrack,
    setFullscreenLyricsOpen,
    setIsPlaying,
    setLyricsMap,
    setNowPlayingOpen,
    setQueue,
    setRenameTrack,
    setSyncEditorTrack,
    setVisualizerOpen,
    setWaveReadyIds,
    shouldAutoPlayRef,
    showToast,
    userPausedRef,
    waveAttemptedRef,
  ]);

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
