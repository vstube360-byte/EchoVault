import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import { TrackRecord } from '../types/music';
import {
  updateArtworkQueueState,
  waitForUiIdle,
  type ArtworkQueueStatus,
} from '../utils/backgroundStore';
import {
  fetchMediaArtForTrack,
  getCachedMediaArtForTrack,
  resolveCoverArtworkUrl,
} from '../utils/mediaArtClient';

interface UseArtworkQueueOptions {
  activeTracks: TrackRecord[];
  isOnline: boolean;
  isLoadingLibrary: boolean;
  isMountedRef: React.MutableRefObject<boolean>;
  onApplyCoverArtwork: (
    trackId: string,
    artworkUrl: string,
    artworkBytes?: number
  ) => Promise<void>;
  showToast: (text: string, tone?: 'info' | 'error') => void;
}

/**
 * Manual, opt-in download queue for song artwork, artist photos, and GIFs/visuals.
 * Never starts automatically — only runs after the user clicks Start Download in Settings.
 */
export function useArtworkQueue({
  activeTracks,
  isOnline,
  isLoadingLibrary,
  isMountedRef,
  onApplyCoverArtwork,
  showToast,
}: UseArtworkQueueOptions) {
  const startedRef = useRef(false);
  const pausedRef = useRef(false);
  const runningRef = useRef(false);
  const activeIdsRef = useRef<Set<string>>(new Set());
  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const savedIdsRef = useRef<Set<string>>(new Set());
  const tracksRef = useRef<TrackRecord[]>(activeTracks);
  const isOnlineRef = useRef(isOnline);
  const onApplyCoverRef = useRef(onApplyCoverArtwork);

  tracksRef.current = activeTracks;
  isOnlineRef.current = isOnline;
  onApplyCoverRef.current = onApplyCoverArtwork;

  // Read offline cache status only — zero network calls on startup.
  useEffect(() => {
    if (isLoadingLibrary || activeTracks.length === 0) return;
    let cancelled = false;
    const library = activeTracks.filter((t) => !t.isSample);
    if (library.length === 0) return;

    Promise.all(
      library.map(async (track) => {
        const cached = await getCachedMediaArtForTrack(track).catch(() => null);
        return { id: track.id, hasCached: Boolean(cached && (cached.artwork.length + cached.images.length + cached.gifs.length > 0)) };
      })
    )
      .then((results) => {
        if (cancelled) return;
        const nextSaved: Record<string, boolean> = {};
        const nextStatus: Record<string, ArtworkQueueStatus> = {};
        for (const r of results) {
          if (r.hasCached) {
            nextSaved[r.id] = true;
            nextStatus[r.id] = 'saved';
            savedIdsRef.current.add(r.id);
          }
        }
        if (Object.keys(nextSaved).length > 0) {
          updateArtworkQueueState((prev) => ({
            ...prev,
            savedIds: { ...prev.savedIds, ...nextSaved },
            statusMap: { ...nextStatus, ...prev.statusMap },
          }));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [activeTracks, isLoadingLibrary]);

  const runQueueLoop = useCallback(async (forceRetryMissing = false) => {
    if (runningRef.current) return;
    runningRef.current = true;
    updateArtworkQueueState({ isDownloading: true, hasStarted: true, isPaused: pausedRef.current });

    try {
      const CONCURRENCY = 2;

      const processNextBatch = async () => {
        const pending = tracksRef.current.filter((t) => {
          if (t.isSample || t.deletedAt) return false;
          if (savedIdsRef.current.has(t.id)) return false;
          if (activeIdsRef.current.has(t.id)) return false;
          if (!forceRetryMissing && attemptedIdsRef.current.has(t.id)) return false;
          return true;
        });
        return pending;
      };

      const worker = async () => {
        while (isMountedRef.current && startedRef.current && !pausedRef.current && isOnlineRef.current) {
          await waitForUiIdle();
          const list = await processNextBatch();
          const nextTrack = list[0];
          if (!nextTrack) break;

          activeIdsRef.current.add(nextTrack.id);
          attemptedIdsRef.current.add(nextTrack.id);
          updateArtworkQueueState((prev) => ({
            ...prev,
            activeTrackIds: Array.from(activeIdsRef.current),
            statusMap: { ...prev.statusMap, [nextTrack.id]: 'downloading' },
          }));

          try {
            const res = await fetchMediaArtForTrack(nextTrack, { forceRefresh: forceRetryMissing });
            const hasAny = res.artwork.length + res.images.length + res.gifs.length > 0;
            if (hasAny) {
              savedIdsRef.current.add(nextTrack.id);
              // Fill in cover artwork for songs that don't have embedded cover art yet
              if (!nextTrack.artworkUrl && res.artwork[0]?.url) {
                const resolved = await resolveCoverArtworkUrl(res.artwork[0].url).catch(() => null);
                if (resolved?.artworkUrl) {
                  await onApplyCoverRef
                    .current(nextTrack.id, resolved.artworkUrl, resolved.artworkBytes)
                    .catch(() => {});
                }
              }
              updateArtworkQueueState((prev) => ({
                ...prev,
                savedIds: { ...prev.savedIds, [nextTrack.id]: true },
                statusMap: { ...prev.statusMap, [nextTrack.id]: 'saved' },
              }));
            } else {
              updateArtworkQueueState((prev) => ({
                ...prev,
                statusMap: { ...prev.statusMap, [nextTrack.id]: 'not_found' },
              }));
            }
          } catch {
            updateArtworkQueueState((prev) => ({
              ...prev,
              statusMap: { ...prev.statusMap, [nextTrack.id]: 'not_found' },
            }));
          } finally {
            activeIdsRef.current.delete(nextTrack.id);
            updateArtworkQueueState({
              activeTrackIds: Array.from(activeIdsRef.current),
            });
          }

          await new Promise((r) => setTimeout(r, 260));
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    } finally {
      runningRef.current = false;
      activeIdsRef.current.clear();
      updateArtworkQueueState({
        isDownloading: false,
        activeTrackIds: [],
      });
    }
  }, [isMountedRef]);

  const handleStartArtworkQueue = useCallback(() => {
    if (!navigator.onLine) {
      showToast('Connect to the internet to download artwork.', 'error');
      return;
    }
    startedRef.current = true;
    pausedRef.current = false;
    updateArtworkQueueState({ hasStarted: true, isPaused: false });
    void runQueueLoop(false);
  }, [runQueueLoop, showToast]);

  const handleToggleArtworkQueuePause = useCallback(() => {
    if (!startedRef.current) {
      handleStartArtworkQueue();
      return;
    }
    const nextPaused = !pausedRef.current;
    pausedRef.current = nextPaused;
    updateArtworkQueueState({ isPaused: nextPaused });
    if (!nextPaused && navigator.onLine) {
      void runQueueLoop(false);
    }
  }, [handleStartArtworkQueue, runQueueLoop]);

  const handleRetryMissingArtwork = useCallback(() => {
    if (!navigator.onLine) {
      showToast('Connect to the internet to retry artwork.', 'error');
      return;
    }
    const resetMap: Record<string, ArtworkQueueStatus> = {};
    for (const t of tracksRef.current) {
      if (t.isSample || t.deletedAt || savedIdsRef.current.has(t.id)) continue;
      attemptedIdsRef.current.delete(t.id);
      resetMap[t.id] = 'pending';
    }
    startedRef.current = true;
    pausedRef.current = false;
    updateArtworkQueueState((prev) => ({
      ...prev,
      hasStarted: true,
      isPaused: false,
      statusMap: { ...prev.statusMap, ...resetMap },
    }));
    void runQueueLoop(true);
  }, [runQueueLoop, showToast]);

  return {
    handleStartArtworkQueue,
    handleToggleArtworkQueuePause,
    handleRetryMissingArtwork,
  };
}
