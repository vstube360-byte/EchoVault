import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { BeatAnimationTrack, TrackRecord } from '../types/music';
import { getAudioBlob, getBeatAnimation, saveBeatAnimationIfTrackExists } from '../db/vaultDb';
import { decodeAudioForWorker, precomputeBeatAnimation } from '../utils/audioVisualizer';
import { updateWaveQueueState, waitForUiIdle } from '../utils/backgroundStore';
import { runWorkerBakeWave } from '../workers/backgroundClient';

interface UseBeatWavePreloaderOptions {
  activeTracks: TrackRecord[];
  isLoadingLibrary: boolean;
  currentTrackId: string | null;
  visualizerOpen: boolean;
  nowPlayingOpen: boolean;
  fullscreenLyricsOpen: boolean;
  tracksRef: React.MutableRefObject<TrackRecord[]>;
  currentTrackIdRef: React.MutableRefObject<string | null>;
  isMountedRef: React.MutableRefObject<boolean>;
}

export function useBeatWavePreloader({
  activeTracks,
  isLoadingLibrary,
  currentTrackId,
  visualizerOpen,
  nowPlayingOpen,
  fullscreenLyricsOpen,
  tracksRef,
  currentTrackIdRef,
  isMountedRef,
}: UseBeatWavePreloaderOptions) {
  const [waveReadyIds, setWaveReadyIds] = useState<Record<string, boolean>>({});
  const [waveQueuePaused, setWaveQueuePaused] = useState(false);
  const [wavePreloadTrigger, setWavePreloadTrigger] = useState(0);
  const [currentWaveAnimation, setCurrentWaveAnimation] = useState<BeatAnimationTrack | null>(null);

  const waveAttemptedRef = useRef<Set<string>>(new Set());
  const waveBatchRunningRef = useRef(false);
  const waveQueuePausedRef = useRef(false);
  const waveReadyIdsRef = useRef<Record<string, boolean>>(waveReadyIds);
  const visualizerOpenRef = useRef(false);

  waveQueuePausedRef.current = waveQueuePaused;
  waveReadyIdsRef.current = waveReadyIds;
  visualizerOpenRef.current = visualizerOpen || nowPlayingOpen || fullscreenLyricsOpen;

  // Load cached 60 FPS beat wave animation for the active track
  useEffect(() => {
    if (!currentTrackId || !waveReadyIds[currentTrackId]) {
      setCurrentWaveAnimation(null);
      return;
    }
    let cancelled = false;
    getBeatAnimation(currentTrackId)
      .then((anim) => {
        if (!cancelled && isMountedRef.current && currentTrackIdRef.current === currentTrackId) {
          setCurrentWaveAnimation(anim);
        }
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) setCurrentWaveAnimation(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrackId, waveReadyIds, currentTrackIdRef, isMountedRef]);

  const handleToggleWaveQueuePause = useCallback(() => {
    setWaveQueuePaused((prev) => {
      const next = !prev;
      updateWaveQueueState({ isPaused: next });
      return next;
    });
  }, []);

  const handleRetryMissingWaves = useCallback(() => {
    const missingIds: string[] = [];
    for (const t of tracksRef.current) {
      if (!t.isSample && !t.deletedAt && !waveReadyIdsRef.current[t.id]) {
        waveAttemptedRef.current.delete(t.id);
        missingIds.push(t.id);
      }
    }
    if (missingIds.length === 0) return;
    updateWaveQueueState((prev) => {
      const nextStatus = { ...prev.statusMap };
      for (const id of missingIds) {
        nextStatus[id] = 'pending';
      }
      return { ...prev, statusMap: nextStatus, isPaused: false };
    });
    setWaveQueuePaused(false);
    setWavePreloadTrigger((n) => n + 1);
  }, [tracksRef]);

  // Automatically preload 60 FPS beat wave animations in Web Worker (yielding to UI scroll/gestures)
  useEffect(() => {
    if (isLoadingLibrary || activeTracks.length === 0) return;
    if (waveQueuePaused) return;
    if (waveBatchRunningRef.current) return;

    const hasPending = activeTracks.some(
      (t) =>
        !t.isSample &&
        !waveReadyIdsRef.current[t.id] &&
        !waveAttemptedRef.current.has(t.id)
    );
    if (!hasPending) return;

    waveBatchRunningRef.current = true;
    updateWaveQueueState({ isPreloading: true });

    (async () => {
      try {
        while (isMountedRef.current && !waveQueuePausedRef.current) {
          if (document.hidden) {
            await new Promise<void>((resolve) => {
              const onVis = () => {
                if (!document.hidden) {
                  document.removeEventListener('visibilitychange', onVis);
                  resolve();
                }
              };
              document.addEventListener('visibilitychange', onVis);
            });
          }
          await waitForUiIdle();
          if (!isMountedRef.current || waveQueuePausedRef.current) break;

          const activeId = currentTrackIdRef.current;
          const activePending = activeId
            ? tracksRef.current.find(
                (t) =>
                  t.id === activeId &&
                  !t.isSample &&
                  !t.deletedAt &&
                  !waveReadyIdsRef.current[t.id] &&
                  !waveAttemptedRef.current.has(t.id)
              )
            : undefined;

          const nextTrack = visualizerOpenRef.current
            ? activePending
            : activePending ||
              tracksRef.current.find(
                (t) =>
                  !t.isSample &&
                  !t.deletedAt &&
                  !waveReadyIdsRef.current[t.id] &&
                  !waveAttemptedRef.current.has(t.id)
              );
          if (!nextTrack) break;

          waveAttemptedRef.current.add(nextTrack.id);
          updateWaveQueueState((prev) => ({
            ...prev,
            activeTrackId: nextTrack.id,
            statusMap: { ...prev.statusMap, [nextTrack.id]: 'preloading' },
          }));

          try {
            const audioBlob = await getAudioBlob(nextTrack.id);
            if (!audioBlob) {
              updateWaveQueueState((prev) => ({
                ...prev,
                statusMap: { ...prev.statusMap, [nextTrack.id]: 'failed' },
              }));
            } else {
              const decoded = await decodeAudioForWorker(audioBlob);
              const stillActive = () =>
                tracksRef.current.some((t) => t.id === nextTrack.id && !t.deletedAt);
              if (!stillActive()) {
                continue;
              }
              const workerAnim = await runWorkerBakeWave(
                nextTrack.id,
                decoded.ch0Buffer,
                decoded.ch1Buffer,
                decoded.sampleRate,
                decoded.duration
              ).catch(() => null);
              if (!stillActive()) {
                continue;
              }
              const anim =
                workerAnim ||
                (await (async () => {
                  const fallbackAnim = await precomputeBeatAnimation(nextTrack.id, audioBlob);
                  const saved = await saveBeatAnimationIfTrackExists(fallbackAnim);
                  return saved ? fallbackAnim : null;
                })());

              if (anim && isMountedRef.current && stillActive()) {
                waveReadyIdsRef.current = { ...waveReadyIdsRef.current, [nextTrack.id]: true };
                setWaveReadyIds((prev) =>
                  prev[nextTrack.id] ? prev : { ...prev, [nextTrack.id]: true }
                );
                updateWaveQueueState((prev) => ({
                  ...prev,
                  readyIds: { ...prev.readyIds, [nextTrack.id]: true },
                  statusMap: { ...prev.statusMap, [nextTrack.id]: 'ready' },
                }));
                if (currentTrackIdRef.current === nextTrack.id) {
                  setCurrentWaveAnimation(anim);
                }
              }
            }
          } catch (err) {
            console.warn('Wave preload failed for', nextTrack.title, err);
            if (isMountedRef.current) {
              updateWaveQueueState((prev) => ({
                ...prev,
                statusMap: { ...prev.statusMap, [nextTrack.id]: 'failed' },
              }));
            }
          } finally {
            updateWaveQueueState((prev) =>
              prev.activeTrackId === nextTrack.id ? { ...prev, activeTrackId: null } : prev
            );
          }

          if (isMountedRef.current && !waveQueuePausedRef.current) {
            await new Promise((resolve) => setTimeout(resolve, 65));
          }
        }
      } finally {
        waveBatchRunningRef.current = false;
        updateWaveQueueState({ isPreloading: false, activeTrackId: null });
      }
    })();
  }, [
    isLoadingLibrary,
    activeTracks,
    waveQueuePaused,
    wavePreloadTrigger,
    currentTrackId,
    visualizerOpen,
    nowPlayingOpen,
    currentTrackIdRef,
    isMountedRef,
    tracksRef,
  ]);

  return {
    waveReadyIds,
    setWaveReadyIds,
    waveAttemptedRef,
    currentWaveAnimation,
    setCurrentWaveAnimation,
    handleToggleWaveQueuePause,
    handleRetryMissingWaves,
  };
}
