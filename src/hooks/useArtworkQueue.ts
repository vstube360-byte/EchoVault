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
  currentTrackId?: string | null;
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

function autoAttemptKey(track: Pick<TrackRecord, 'id' | 'title' | 'artist'>): string {
  return `${track.id}::${(track.title || '').trim().toLowerCase()}::${(track.artist || '').trim().toLowerCase()}`;
}

/**
 * Automatically fetches missing cover artwork online for songs that don't have embedded art,
 * prioritizing the currently playing track. Also keeps the manual Start/Pause/Retry download
 * queue in Settings for fetching full artwork & artist photo packs across the library.
 */
export function useArtworkQueue({
  activeTracks,
  currentTrackId = null,
  isOnline,
  isLoadingLibrary,
  isMountedRef,
  onApplyCoverArtwork,
  showToast,
}: UseArtworkQueueOptions) {
  const startedRef = useRef(false);
  const pausedRef = useRef(false);
  const runningRef = useRef(false);
  const autoRunningRef = useRef(false);
  const activeIdsRef = useRef<Set<string>>(new Set());
  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const autoAttemptedRef = useRef<Set<string>>(new Set());
  const savedIdsRef = useRef<Set<string>>(new Set());
  const tracksRef = useRef<TrackRecord[]>(activeTracks);
  const currentTrackIdRef = useRef<string | null>(currentTrackId);
  const isOnlineRef = useRef(isOnline);
  const onApplyCoverRef = useRef(onApplyCoverArtwork);

  tracksRef.current = activeTracks;
  currentTrackIdRef.current = currentTrackId;
  isOnlineRef.current = isOnline;
  onApplyCoverRef.current = onApplyCoverArtwork;

  // Read offline cache status and immediately apply cached cover art for songs missing covers.
  // Also prune deleted track IDs so removed songs never leave stale entries behind.
  useEffect(() => {
    const validIds = new Set(activeTracks.filter((t) => !t.deletedAt).map((t) => t.id));
    for (const id of savedIdsRef.current) {
      if (!validIds.has(id)) savedIdsRef.current.delete(id);
    }
    for (const id of attemptedIdsRef.current) {
      if (!validIds.has(id)) attemptedIdsRef.current.delete(id);
    }
    for (const key of autoAttemptedRef.current) {
      const id = key.split('::', 1)[0];
      if (!validIds.has(id)) autoAttemptedRef.current.delete(key);
    }

    if (isLoadingLibrary || activeTracks.length === 0) return;
    let cancelled = false;
    const library = activeTracks.filter((t) => !t.isSample && !t.deletedAt);
    if (library.length === 0) return;

    Promise.all(
      library.map(async (track) => {
        const cached = await getCachedMediaArtForTrack(track).catch(() => null);
        return {
          track,
          cached,
          hasCached: Boolean(
            cached && cached.artwork.length + cached.images.length + cached.gifs.length > 0
          ),
        };
      })
    )
      .then(async (results) => {
        if (cancelled) return;
        const nextSaved: Record<string, boolean> = {};
        const nextStatus: Record<string, ArtworkQueueStatus> = {};
        for (const r of results) {
          if (r.hasCached) {
            nextSaved[r.track.id] = true;
            nextStatus[r.track.id] = 'saved';
            savedIdsRef.current.add(r.track.id);
            if (!r.track.artworkUrl && r.cached?.artwork[0]?.url) {
              const latest = tracksRef.current.find((t) => t.id === r.track.id && !t.deletedAt);
              if (latest && !latest.artworkUrl) {
                const resolved = await resolveCoverArtworkUrl(r.cached.artwork[0].url).catch(
                  () => null
                );
                if (!cancelled && isMountedRef.current && resolved?.artworkUrl) {
                  const stillMissing = tracksRef.current.find(
                    (t) => t.id === r.track.id && !t.deletedAt && !t.artworkUrl
                  );
                  if (stillMissing) {
                    await onApplyCoverRef
                      .current(r.track.id, resolved.artworkUrl, resolved.artworkBytes)
                      .catch(() => {});
                  }
                }
              }
            }
          }
        }
        if (!cancelled && Object.keys(nextSaved).length > 0) {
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
  }, [activeTracks, isLoadingLibrary, isMountedRef]);

  // Automatic background fetch strictly for songs missing cover art (never overwrites existing covers).
  const runAutoMissingCoverLoop = useCallback(async () => {
    if (autoRunningRef.current || !isOnlineRef.current) return;
    autoRunningRef.current = true;

    try {
      const CONCURRENCY = 2;

      const pickNextMissingCover = (): TrackRecord | null => {
        const missing = tracksRef.current.filter((t) => {
          if (t.isSample || t.deletedAt || t.artworkUrl) return false;
          if (activeIdsRef.current.has(t.id)) return false;
          if (autoAttemptedRef.current.has(autoAttemptKey(t))) return false;
          return true;
        });
        if (missing.length === 0) return null;
        const playingId = currentTrackIdRef.current;
        if (playingId) {
          const playingIdx = missing.findIndex((t) => t.id === playingId);
          if (playingIdx > 0) return missing[playingIdx];
        }
        return missing[0];
      };

      const worker = async () => {
        while (isMountedRef.current && isOnlineRef.current) {
          await waitForUiIdle();
          const nextTrack = pickNextMissingCover();
          if (!nextTrack) break;

          const key = autoAttemptKey(nextTrack);
          activeIdsRef.current.add(nextTrack.id);
          autoAttemptedRef.current.add(key);

          try {
            const res = await fetchMediaArtForTrack(nextTrack);
            if (!isMountedRef.current) break;

            const hasAny = res.artwork.length + res.images.length + res.gifs.length > 0;
            const stillMissing = tracksRef.current.find(
              (t) => t.id === nextTrack.id && !t.deletedAt && !t.artworkUrl
            );

            if (stillMissing && res.artwork[0]?.url) {
              const resolved = await resolveCoverArtworkUrl(res.artwork[0].url).catch(() => null);
              if (isMountedRef.current && resolved?.artworkUrl) {
                const verifyMissing = tracksRef.current.find(
                  (t) => t.id === nextTrack.id && !t.deletedAt && !t.artworkUrl
                );
                if (verifyMissing) {
                  await onApplyCoverRef
                    .current(nextTrack.id, resolved.artworkUrl, resolved.artworkBytes)
                    .catch(() => {});
                }
              }
            }

            if (hasAny) {
              savedIdsRef.current.add(nextTrack.id);
              updateArtworkQueueState((prev) => ({
                ...prev,
                savedIds: { ...prev.savedIds, [nextTrack.id]: true },
                statusMap: { ...prev.statusMap, [nextTrack.id]: 'saved' },
              }));
            }
          } catch {
            // Silently keep trying remaining songs; failed tracks can still be retried in Settings.
          } finally {
            activeIdsRef.current.delete(nextTrack.id);
          }

          await new Promise((r) => setTimeout(r, 240));
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    } finally {
      autoRunningRef.current = false;
    }
  }, [isMountedRef]);

  useEffect(() => {
    if (isLoadingLibrary || !isOnline) return;
    const hasMissing = activeTracks.some(
      (t) => !t.isSample && !t.deletedAt && !t.artworkUrl && !autoAttemptedRef.current.has(autoAttemptKey(t))
    );
    if (!hasMissing) return;
    void runAutoMissingCoverLoop();
  }, [activeTracks, currentTrackId, isLoadingLibrary, isOnline, runAutoMissingCoverLoop]);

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
      autoAttemptedRef.current.delete(autoAttemptKey(t));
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
