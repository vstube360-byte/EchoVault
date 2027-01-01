import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  LyricRecord,
  LyricsSourceId,
  StorageBreakdown,
  TrackRecord,
} from '../types/music';
import {
  clearAllLyrics,
  deleteLyric,
  getStorageBreakdown,
  saveLyric,
  saveLyricIfTrackExists,
  updateTrackIfExists,
} from '../db/vaultDb';
import { matchLyricToTrack, parseLyricsFile } from '../utils/lyricsParser';
import {
  type OnlineLyricsResult,
  getBlockWordLyrics,
  getDefaultLyricsSource,
  getLyricsAutoFallback,
  getLyricsSourceLabel,
  getSkippedLyricsSyncIds,
  saveBlockWordLyrics,
  saveDefaultLyricsSource,
  saveLyricsAutoFallback,
  saveSkippedLyricsSyncIds,
} from '../utils/onlineLyrics';
import { fetchLyrics as fetchSpicyLyrics } from '../utils/lyrics/spicy/fetchLyrics';
import { enrichLyricRomanization, needsServerRomanization } from '../utils/romanize';
import { updateLyricsQueueState, waitForUiIdle } from '../utils/backgroundStore';
import {
  getShowLyricsInMediaPlayer,
  saveShowLyricsInMediaPlayer,
} from '../utils/mediaSession';
import { runWorkerFetchLyrics } from '../workers/backgroundClient';

interface UseLyricsSyncOptions {
  activeTracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  setLyricsMap: React.Dispatch<React.SetStateAction<Record<string, LyricRecord>>>;
  lyricsMapRef: React.MutableRefObject<Record<string, LyricRecord>>;
  tracksRef: React.MutableRefObject<TrackRecord[]>;
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setStorageBreakdown: React.Dispatch<React.SetStateAction<StorageBreakdown>>;
  currentTrack: TrackRecord | null;
  isOnline: boolean;
  isLoadingLibrary: boolean;
  isMountedRef: React.MutableRefObject<boolean>;
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (
    text: string,
    tone?: 'info' | 'error',
    action?: { label: string; onAction: () => void }
  ) => void;
}

export function useLyricsSync({
  activeTracks,
  lyricsMap,
  setLyricsMap,
  lyricsMapRef,
  tracksRef,
  setTracks,
  setStorageBreakdown,
  currentTrack,
  isOnline,
  isLoadingLibrary,
  isMountedRef,
  refreshLibraryFromDb,
  showToast,
}: UseLyricsSyncOptions) {
  const [defaultLyricsSource, setDefaultLyricsSource] = useState<LyricsSourceId>(() =>
    getDefaultLyricsSource()
  );
  const [lyricsAutoFallback, setLyricsAutoFallback] = useState<boolean>(() =>
    getLyricsAutoFallback()
  );
  const [blockWordLyrics, setBlockWordLyrics] = useState<boolean>(() =>
    getBlockWordLyrics()
  );
  const [skippedLyricsSyncIds, setSkippedLyricsSyncIds] = useState<string[]>(() =>
    getSkippedLyricsSyncIds()
  );
  const [showLyricsInMediaPlayer, setShowLyricsInMediaPlayer] = useState<boolean>(() =>
    getShowLyricsInMediaPlayer()
  );
  const [fetchingLyricsTrackId, setFetchingLyricsTrackId] = useState<string | null>(null);
  const [fetchingLyricsSourceLabel, setFetchingLyricsSourceLabel] = useState<string | null>(null);
  const [failedSourcesByTrack, setFailedSourcesByTrack] = useState<
    Record<string, LyricsSourceId[]>
  >({});
  const [lyricsQueuePaused, setLyricsQueuePaused] = useState(false);
  const [lyricsSyncTrigger, setLyricsSyncTrigger] = useState(0);

  const autoLyricAttemptedRef = useRef<Set<string>>(new Set());
  const autoLyricInFlightRef = useRef<Set<string>>(new Set());
  const manualLyricInFlightRef = useRef<Set<string>>(new Set());
  const activeQueueIdsRef = useRef<Set<string>>(new Set());
  const lyricFetchSeqRef = useRef<Record<string, number>>({});
  const rateLimitRetriesRef = useRef<Record<string, number>>({});
  const cooldownUntilRef = useRef<number>(0);
  const adaptiveConcurrencyRef = useRef<number>(4);
  const romanizeCheckedRef = useRef<Set<string>>(new Set());
  const wordUpgradeTargetIdsRef = useRef<Set<string>>(new Set());
  const wordUpgradeCountRef = useRef<number>(0);
  const [isUpgradingWordSync, setIsUpgradingWordSync] = useState(false);
  const isUpgradingWordSyncRef = useRef<boolean>(false);
  const batchAutoSyncRunningRef = useRef(false);
  const lyricsQueuePausedRef = useRef(false);
  const currentTrackIdRef = useRef<string | null>(currentTrack?.id ?? null);

  const defaultLyricsSourceRef = useRef<LyricsSourceId>(defaultLyricsSource);
  const lyricsAutoFallbackRef = useRef<boolean>(lyricsAutoFallback);
  const blockWordLyricsRef = useRef<boolean>(blockWordLyrics);
  const skippedLyricsSyncIdsRef = useRef<Set<string>>(new Set(skippedLyricsSyncIds));
  const showLyricsInMediaPlayerRef = useRef<boolean>(showLyricsInMediaPlayer);

  currentTrackIdRef.current = currentTrack?.id ?? null;
  lyricsQueuePausedRef.current = lyricsQueuePaused;
  defaultLyricsSourceRef.current = defaultLyricsSource;
  lyricsAutoFallbackRef.current = lyricsAutoFallback;
  blockWordLyricsRef.current = blockWordLyrics;
  skippedLyricsSyncIdsRef.current = new Set(skippedLyricsSyncIds);
  showLyricsInMediaPlayerRef.current = showLyricsInMediaPlayer;
  isUpgradingWordSyncRef.current = isUpgradingWordSync;

  const markQueueTrackActive = useCallback((trackId: string, active: boolean) => {
    if (active) {
      activeQueueIdsRef.current.add(trackId);
    } else {
      activeQueueIdsRef.current.delete(trackId);
    }
    const ids = Array.from(activeQueueIdsRef.current);
    updateLyricsQueueState((prev) => ({
      ...prev,
      activeTrackIds: ids,
      activeTrackId: ids[0] ?? null,
      statusMap: active ? { ...prev.statusMap, [trackId]: 'syncing' } : prev.statusMap,
    }));
  }, []);

  // Reflect persisted skipped IDs in the queue store on mount
  useEffect(() => {
    if (skippedLyricsSyncIds.length === 0) return;
    updateLyricsQueueState((prev) => {
      const nextStatus = { ...prev.statusMap };
      let changed = false;
      for (const id of skippedLyricsSyncIds) {
        if (nextStatus[id] !== 'skipped' && !lyricsMapRef.current[id]) {
          nextStatus[id] = 'skipped';
          changed = true;
        }
      }
      return changed ? { ...prev, statusMap: nextStatus } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectDefaultLyricsSource = useCallback(
    (sourceId: LyricsSourceId) => {
      setDefaultLyricsSource(sourceId);
      defaultLyricsSourceRef.current = sourceId;
      saveDefaultLyricsSource(sourceId);
      showToast(`Default lyrics source set to ${getLyricsSourceLabel(sourceId)}.`);
    },
    [showToast]
  );

  const handleToggleLyricsAutoFallback = useCallback((enabled: boolean) => {
    setLyricsAutoFallback(enabled);
    lyricsAutoFallbackRef.current = enabled;
    saveLyricsAutoFallback(enabled);
  }, []);

  const handleToggleBlockWordLyrics = useCallback((enabled: boolean) => {
    setBlockWordLyrics(enabled);
    blockWordLyricsRef.current = enabled;
    saveBlockWordLyrics(enabled);
  }, []);

  const handleToggleShowLyricsInMediaPlayer = useCallback((enabled: boolean) => {
    setShowLyricsInMediaPlayer(enabled);
    showLyricsInMediaPlayerRef.current = enabled;
    saveShowLyricsInMediaPlayer(enabled);
  }, []);

  const handleToggleSkipLyricsSync = useCallback(
    (trackId: string) => {
      const targetTrack = tracksRef.current.find((t) => t.id === trackId);
      setSkippedLyricsSyncIds((prev) => {
        const isCurrentlySkipped = prev.includes(trackId);
        const next = isCurrentlySkipped
          ? prev.filter((id) => id !== trackId)
          : [...prev, trackId];
        skippedLyricsSyncIdsRef.current = new Set(next);
        saveSkippedLyricsSyncIds(next);

        if (!isCurrentlySkipped) {
          autoLyricAttemptedRef.current.add(trackId);
          updateLyricsQueueState((q) => ({
            ...q,
            statusMap: {
              ...q.statusMap,
              [trackId]: lyricsMapRef.current[trackId] ? 'saved' : 'skipped',
            },
          }));
          showToast(
            targetTrack
              ? `Skipped auto-sync for "${targetTrack.title}".`
              : 'Skipped lyrics auto-sync for song.'
          );
        } else {
          autoLyricAttemptedRef.current.delete(trackId);
          updateLyricsQueueState((q) => {
            const nextStatus = { ...q.statusMap };
            if (lyricsMapRef.current[trackId]) {
              nextStatus[trackId] = 'saved';
            } else {
              delete nextStatus[trackId];
            }
            return { ...q, statusMap: nextStatus };
          });
          if (!lyricsMapRef.current[trackId]) {
            setLyricsSyncTrigger((n) => n + 1);
          }
          showToast(
            targetTrack
              ? `Auto-sync enabled for "${targetTrack.title}".`
              : 'Lyrics auto-sync enabled for song.'
          );
        }
        return next;
      });
    },
    [lyricsMapRef, showToast, tracksRef]
  );

  // Automatic Song Recognition + Multi-Source Online Lyrics (auto-saves working source as default)
  const handleFetchOnlineLyrics = useCallback(
    async (
      track: TrackRecord,
      options?: {
        silent?: boolean;
        preferredSource?: LyricsSourceId;
        sourceOnly?: boolean;
      }
    ) => {
      const targetSource = options?.preferredSource ?? defaultLyricsSourceRef.current;
      const strictSingle =
        typeof options?.sourceOnly === 'boolean'
          ? options.sourceOnly
          : !lyricsAutoFallbackRef.current;

      if (!navigator.onLine) {
        if (!options?.silent) {
          showToast(
            `Offline — connect to the internet once to fetch lyrics from ${getLyricsSourceLabel(targetSource)}.`,
            'error'
          );
        }
        return false;
      }
      if (options?.silent) {
        if (
          skippedLyricsSyncIdsRef.current.has(track.id) ||
          autoLyricInFlightRef.current.has(track.id) ||
          manualLyricInFlightRef.current.has(track.id)
        ) {
          return false;
        }
      } else if (manualLyricInFlightRef.current.has(track.id)) {
        return false;
      }

      const fetchSeq = (lyricFetchSeqRef.current[track.id] ?? 0) + 1;
      lyricFetchSeqRef.current[track.id] = fetchSeq;

      autoLyricAttemptedRef.current.add(track.id);
      if (options?.silent) {
        autoLyricInFlightRef.current.add(track.id);
      } else {
        manualLyricInFlightRef.current.add(track.id);
        setFetchingLyricsTrackId(track.id);
        setFetchingLyricsSourceLabel(
          strictSingle
            ? getLyricsSourceLabel(targetSource)
            : `${getLyricsSourceLabel(targetSource)} & fallbacks`
        );
      }
      markQueueTrackActive(track.id, true);

      try {
        if (options?.silent) {
          const wRes = await runWorkerFetchLyrics(track, {
            preferredSource: targetSource,
            sourceOnly: strictSingle,
            preferWordLyrics: !blockWordLyricsRef.current,
          });
          if (lyricFetchSeqRef.current[track.id] !== fetchSeq) {
            return false;
          }
          if (wRes.updatedTrack) {
            const finalized = wRes.updatedTrack;
            setTracks((prev) => prev.map((t) => (t.id === finalized.id ? finalized : t)));
          }
          if (wRes.found && wRes.lyric) {
            setLyricsMap((prev) => ({ ...prev, [track.id]: wRes.lyric! }));
            if (wRes.sourceId && wRes.sourceId !== defaultLyricsSourceRef.current) {
              setDefaultLyricsSource(wRes.sourceId);
              defaultLyricsSourceRef.current = wRes.sourceId;
              saveDefaultLyricsSource(wRes.sourceId);
            }
            updateLyricsQueueState((prev) => ({
              ...prev,
              statusMap: { ...prev.statusMap, [track.id]: 'saved' },
            }));
            return true;
          }
          updateLyricsQueueState((prev) => ({
            ...prev,
            statusMap: { ...prev.statusMap, [track.id]: 'not_found' },
          }));
          return false;
        }

        let result: OnlineLyricsResult | null = null;
        let lastErr: unknown = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const spicyRes = await fetchSpicyLyrics(track, {
              preferredSource: targetSource,
              sourceOnly: strictSingle,
              preferWordLyrics: !blockWordLyricsRef.current,
              bypassCache: true,
            });
            result = spicyRes.result;
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            if (attempt < 2 && isMountedRef.current && navigator.onLine) {
              await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
            }
          }
        }
        if (!result) {
          throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch online lyrics.');
        }

        let didUpdateTrackMeta = false;
        let updatedTrackRecord: TrackRecord | null = null;

        if (result.recognized) {
          const isUnknownArtist =
            !track.artist || /^unknown(\s+artist)?$/i.test(track.artist.trim());
          const isGenericAlbum =
            !track.album || /^local\s*import$/i.test(track.album.trim());

          const resolvedArt = track.artworkUrl || result.recognized.artworkUrl;
          const nextTrack: TrackRecord = {
            ...track,
            title:
              isUnknownArtist && result.recognized.title
                ? result.recognized.title
                : track.title,
            artist:
              isUnknownArtist &&
              result.recognized.artist &&
              !/^unknown/i.test(result.recognized.artist)
                ? result.recognized.artist
                : track.artist,
            album:
              isGenericAlbum && result.recognized.album
                ? result.recognized.album
                : track.album,
            artworkUrl: resolvedArt,
            artworkBytes:
              !track.artworkBytes && resolvedArt?.startsWith('data:')
                ? new Blob([resolvedArt]).size
                : track.artworkBytes,
          };

          if (
            nextTrack.title !== track.title ||
            nextTrack.artist !== track.artist ||
            nextTrack.album !== track.album ||
            nextTrack.artworkUrl !== track.artworkUrl
          ) {
            const didUpdate = await updateTrackIfExists(nextTrack);
            if (didUpdate) {
              updatedTrackRecord = nextTrack;
              didUpdateTrackMeta = true;
            }
          }
        }

        if (result.found && result.lyric) {
          const didSaveLyric = await saveLyricIfTrackExists(result.lyric);
          if (!didSaveLyric) return false;
          setLyricsMap((prev) => ({ ...prev, [track.id]: result.lyric! }));
          setFailedSourcesByTrack((prev) => {
            if (!prev[track.id]) return prev;
            const copy = { ...prev };
            delete copy[track.id];
            return copy;
          });

          const switchedDefault =
            Boolean(result.sourceId) && result.sourceId !== defaultLyricsSourceRef.current;
          if (switchedDefault) {
            setDefaultLyricsSource(result.sourceId);
            defaultLyricsSourceRef.current = result.sourceId;
            saveDefaultLyricsSource(result.sourceId);
          }

          updateLyricsQueueState((prev) => ({
            ...prev,
            statusMap: { ...prev.statusMap, [track.id]: 'saved' },
          }));
          if (didUpdateTrackMeta && updatedTrackRecord) {
            const finalized = updatedTrackRecord;
            setTracks((prev) => prev.map((t) => (t.id === finalized.id ? finalized : t)));
          }
          await refreshLibraryFromDb();
          const lyricKind =
            result.lyric.syncMode === 'word'
              ? 'word-synced lyrics'
              : result.lyric.syncMode === 'plain'
                ? 'lyrics'
                : 'synced lyrics';
          showToast(
            switchedDefault
              ? `Saved ${lyricKind} via ${result.source} — set ${result.source} as your default source.`
              : `Saved ${lyricKind} offline for "${
                  result.recognized?.title || track.title
                }" (${result.source}).`
          );
          return true;
        }

        if (didUpdateTrackMeta && updatedTrackRecord) {
          const finalized = updatedTrackRecord;
          setTracks((prev) => prev.map((t) => (t.id === finalized.id ? finalized : t)));
          await refreshLibraryFromDb();
        }
        setFailedSourcesByTrack((prev) => {
          const existing = prev[track.id] || [];
          const merged = Array.from(
            new Set([...existing, ...(result?.triedSources ?? [targetSource])])
          );
          return { ...prev, [track.id]: merged };
        });
        updateLyricsQueueState((prev) => ({
          ...prev,
          statusMap: { ...prev.statusMap, [track.id]: 'not_found' },
        }));
        showToast(
          result.instrumental
            ? `"${track.title}" is marked as instrumental.`
            : strictSingle
              ? `No lyrics on ${getLyricsSourceLabel(targetSource)} for "${track.title}" — try another source.`
              : `No lyrics found online for "${track.title}" — try another source or import a file.`
        );
        return false;
      } catch (err) {
        updateLyricsQueueState((prev) => ({
          ...prev,
          statusMap: { ...prev.statusMap, [track.id]: 'not_found' },
        }));
        if (!options?.silent) {
          const msg = err instanceof Error ? err.message : 'Failed to fetch online lyrics.';
          showToast(msg, 'error');
        }
        return false;
      } finally {
        if (options?.silent) {
          autoLyricInFlightRef.current.delete(track.id);
        } else {
          manualLyricInFlightRef.current.delete(track.id);
          setFetchingLyricsTrackId((prev) => (prev === track.id ? null : prev));
          setFetchingLyricsSourceLabel(null);
        }
        if (
          !autoLyricInFlightRef.current.has(track.id) &&
          !manualLyricInFlightRef.current.has(track.id)
        ) {
          markQueueTrackActive(track.id, false);
        }
      }
    },
    [isMountedRef, markQueueTrackActive, refreshLibraryFromDb, setLyricsMap, setTracks, showToast]
  );

  // Silent worker-backed sync returning rate-limit signals for the adaptive parallel pool
  const runSilentLyricSync = useCallback(
    async (
      track: TrackRecord
    ): Promise<{ saved: boolean; rateLimited: boolean; retryAfterMs: number }> => {
      if (
        !navigator.onLine ||
        skippedLyricsSyncIdsRef.current.has(track.id) ||
        autoLyricInFlightRef.current.has(track.id) ||
        manualLyricInFlightRef.current.has(track.id)
      ) {
        return { saved: false, rateLimited: false, retryAfterMs: 0 };
      }

      const isUpgradeTarget = wordUpgradeTargetIdsRef.current.has(track.id);
      const existingLyric = lyricsMapRef.current[track.id];
      const targetSource = defaultLyricsSourceRef.current;
      const strictSingle = isUpgradeTarget ? false : !lyricsAutoFallbackRef.current;
      const fetchSeq = (lyricFetchSeqRef.current[track.id] ?? 0) + 1;
      lyricFetchSeqRef.current[track.id] = fetchSeq;

      autoLyricAttemptedRef.current.add(track.id);
      autoLyricInFlightRef.current.add(track.id);
      markQueueTrackActive(track.id, true);

      try {
        const wRes = await runWorkerFetchLyrics(track, {
          preferredSource: targetSource,
          sourceOnly: strictSingle,
          preferWordLyrics: !blockWordLyricsRef.current,
          existingSyncMode: isUpgradeTarget && existingLyric ? existingLyric.syncMode : undefined,
        });
        if (lyricFetchSeqRef.current[track.id] !== fetchSeq) {
          wordUpgradeTargetIdsRef.current.delete(track.id);
          return { saved: false, rateLimited: false, retryAfterMs: 0 };
        }
        if (wRes.updatedTrack) {
          const finalized = wRes.updatedTrack;
          setTracks((prev) => prev.map((t) => (t.id === finalized.id ? finalized : t)));
        }
        if (wRes.found && wRes.lyric) {
          delete rateLimitRetriesRef.current[track.id];
          wordUpgradeTargetIdsRef.current.delete(track.id);
          if (wRes.upgraded) {
            wordUpgradeCountRef.current += 1;
          }
          setLyricsMap((prev) => ({ ...prev, [track.id]: wRes.lyric! }));
          if (wRes.sourceId && wRes.sourceId !== defaultLyricsSourceRef.current) {
            setDefaultLyricsSource(wRes.sourceId);
            defaultLyricsSourceRef.current = wRes.sourceId;
            saveDefaultLyricsSource(wRes.sourceId);
          }
          updateLyricsQueueState((prev) => ({
            ...prev,
            statusMap: { ...prev.statusMap, [track.id]: 'saved' },
          }));
          return { saved: true, rateLimited: false, retryAfterMs: 0 };
        }

        if (wRes.rateLimited) {
          const retries = (rateLimitRetriesRef.current[track.id] ?? 0) + 1;
          rateLimitRetriesRef.current[track.id] = retries;
          if (retries <= 2) {
            autoLyricAttemptedRef.current.delete(track.id);
            updateLyricsQueueState((prev) => ({
              ...prev,
              statusMap: { ...prev.statusMap, [track.id]: isUpgradeTarget ? 'saved' : 'pending' },
            }));
          } else {
            wordUpgradeTargetIdsRef.current.delete(track.id);
            updateLyricsQueueState((prev) => ({
              ...prev,
              statusMap: { ...prev.statusMap, [track.id]: isUpgradeTarget ? 'saved' : 'not_found' },
            }));
          }
          return {
            saved: false,
            rateLimited: true,
            retryAfterMs: wRes.retryAfterMs ?? 12_000,
          };
        }

        wordUpgradeTargetIdsRef.current.delete(track.id);
        updateLyricsQueueState((prev) => ({
          ...prev,
          statusMap: { ...prev.statusMap, [track.id]: isUpgradeTarget ? 'saved' : 'not_found' },
        }));
        return { saved: false, rateLimited: false, retryAfterMs: 0 };
      } catch {
        wordUpgradeTargetIdsRef.current.delete(track.id);
        updateLyricsQueueState((prev) => ({
          ...prev,
          statusMap: { ...prev.statusMap, [track.id]: isUpgradeTarget ? 'saved' : 'not_found' },
        }));
        return { saved: false, rateLimited: false, retryAfterMs: 0 };
      } finally {
        autoLyricInFlightRef.current.delete(track.id);
        if (!manualLyricInFlightRef.current.has(track.id)) {
          markQueueTrackActive(track.id, false);
        }
      }
    },
    [lyricsMapRef, markQueueTrackActive, setLyricsMap, setTracks]
  );

  const hasLyricsMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const id of Object.keys(lyricsMap)) {
      map[id] = true;
    }
    return map;
  }, [lyricsMap]);

  const handleToggleLyricsQueuePause = useCallback(() => {
    setLyricsQueuePaused((prev) => {
      const next = !prev;
      updateLyricsQueueState({ isPaused: next });
      return next;
    });
  }, []);

  const handleRetryMissingLyrics = useCallback(() => {
    const missingIds: string[] = [];
    for (const t of tracksRef.current) {
      if (
        !t.isSample &&
        !t.deletedAt &&
        !lyricsMapRef.current[t.id] &&
        !skippedLyricsSyncIdsRef.current.has(t.id)
      ) {
        autoLyricAttemptedRef.current.delete(t.id);
        delete rateLimitRetriesRef.current[t.id];
        missingIds.push(t.id);
      }
    }
    if (missingIds.length === 0) return;
    cooldownUntilRef.current = 0;
    adaptiveConcurrencyRef.current = 4;
    updateLyricsQueueState((prev) => {
      const nextStatus = { ...prev.statusMap };
      for (const id of missingIds) {
        nextStatus[id] = 'pending';
      }
      return { ...prev, statusMap: nextStatus, isPaused: false, rateLimitedUntil: null };
    });
    setLyricsQueuePaused(false);
    setLyricsSyncTrigger((n) => n + 1);
  }, [lyricsMapRef, tracksRef]);

  const wordUpgradeCandidateCount = useMemo(() => {
    if (blockWordLyrics) return 0;
    const skippedSet = new Set(skippedLyricsSyncIds);
    let count = 0;
    for (const t of activeTracks) {
      if (t.isSample || skippedSet.has(t.id)) continue;
      const ly = lyricsMap[t.id];
      if (ly && ly.syncMode !== 'word') {
        count++;
      }
    }
    return count;
  }, [activeTracks, blockWordLyrics, lyricsMap, skippedLyricsSyncIds]);

  const handleUpgradeToWordSync = useCallback(() => {
    if (blockWordLyricsRef.current) {
      showToast('Turn off "Block word lyrics" in Settings to upgrade to word-synced lyrics.', 'error');
      return;
    }
    if (!navigator.onLine) {
      showToast('Connect to the internet to upgrade lyrics to word-synced.', 'error');
      return;
    }
    const targetIds: string[] = [];
    for (const t of tracksRef.current) {
      if (t.isSample || t.deletedAt || skippedLyricsSyncIdsRef.current.has(t.id)) continue;
      const existing = lyricsMapRef.current[t.id];
      if (existing && existing.syncMode !== 'word') {
        targetIds.push(t.id);
        wordUpgradeTargetIdsRef.current.add(t.id);
        autoLyricAttemptedRef.current.delete(t.id);
        delete rateLimitRetriesRef.current[t.id];
      }
    }
    if (targetIds.length === 0) {
      showToast('All synced songs already have word-by-word lyrics.');
      return;
    }
    wordUpgradeCountRef.current = 0;
    cooldownUntilRef.current = 0;
    adaptiveConcurrencyRef.current = 4;
    setIsUpgradingWordSync(true);
    isUpgradingWordSyncRef.current = true;
    setLyricsQueuePaused(false);
    updateLyricsQueueState({ isPaused: false, rateLimitedUntil: null });
    setLyricsSyncTrigger((n) => n + 1);
    showToast(
      `Scanning ${targetIds.length} ${targetIds.length === 1 ? 'song' : 'songs'} for word-synced lyrics...`
    );
  }, [lyricsMapRef, showToast, tracksRef]);

  // Automatically fetch lyrics for all missing tracks (or word-upgrade targets) via an adaptive rate-limit-aware pool
  useEffect(() => {
    if (isLoadingLibrary || !isOnline || activeTracks.length === 0) return;
    if (lyricsQueuePaused) return;
    if (batchAutoSyncRunningRef.current) return;

    const hasPending = activeTracks.some((t) => {
      if (t.isSample || skippedLyricsSyncIdsRef.current.has(t.id)) return false;
      if (autoLyricAttemptedRef.current.has(t.id)) return false;
      if (wordUpgradeTargetIdsRef.current.has(t.id)) return true;
      return !lyricsMapRef.current[t.id];
    });
    if (!hasPending) return;

    const MAX_CONCURRENCY = 4;
    batchAutoSyncRunningRef.current = true;
    adaptiveConcurrencyRef.current = MAX_CONCURRENCY;
    updateLyricsQueueState({ isSyncing: true, rateLimitedUntil: null });

    const waitUntilVisibleAndActive = async () => {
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
    };

    const waitOutCooldown = async () => {
      while (
        isMountedRef.current &&
        navigator.onLine &&
        !lyricsQueuePausedRef.current &&
        Date.now() < cooldownUntilRef.current
      ) {
        const remaining = cooldownUntilRef.current - Date.now();
        await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 1000)));
      }
      if (Date.now() >= cooldownUntilRef.current) {
        updateLyricsQueueState((prev) =>
          prev.rateLimitedUntil ? { ...prev, rateLimitedUntil: null } : prev
        );
      }
    };

    const pickNextTrack = (): TrackRecord | null => {
      const playingId = currentTrackIdRef.current;
      let fallback: TrackRecord | null = null;
      for (const t of tracksRef.current) {
        const isUpgrade = wordUpgradeTargetIdsRef.current.has(t.id);
        if (
          t.isSample ||
          t.deletedAt ||
          (!isUpgrade && lyricsMapRef.current[t.id]) ||
          skippedLyricsSyncIdsRef.current.has(t.id) ||
          autoLyricAttemptedRef.current.has(t.id) ||
          autoLyricInFlightRef.current.has(t.id) ||
          manualLyricInFlightRef.current.has(t.id)
        ) {
          continue;
        }
        if (playingId && t.id === playingId) return t;
        if (!fallback) fallback = t;
      }
      return fallback;
    };

    (async () => {
      let savedCount = 0;
      let activeWorkers = 0;
      let storageRefreshTimer: ReturnType<typeof setTimeout> | null = null;

      const scheduleStorageRefresh = () => {
        if (storageRefreshTimer) return;
        storageRefreshTimer = setTimeout(() => {
          storageRefreshTimer = null;
          if (!isMountedRef.current) return;
          getStorageBreakdown()
            .then((bd) => {
              if (isMountedRef.current) setStorageBreakdown(bd);
            })
            .catch(() => {});
        }, 1200);
      };

      const runWorker = async (workerIndex: number) => {
        if (workerIndex > 0) {
          // Small stagger so initial parallel burst spreads smoothly across rate limiters
          await new Promise((resolve) => setTimeout(resolve, workerIndex * 90));
        }

        while (isMountedRef.current && navigator.onLine && !lyricsQueuePausedRef.current) {
          await waitUntilVisibleAndActive();
          if (!isMountedRef.current || !navigator.onLine || lyricsQueuePausedRef.current) break;

          if (Date.now() < cooldownUntilRef.current) {
            await waitOutCooldown();
            if (!isMountedRef.current || !navigator.onLine || lyricsQueuePausedRef.current) break;
          }

          if (workerIndex >= adaptiveConcurrencyRef.current) {
            await new Promise((resolve) => setTimeout(resolve, 400));
            continue;
          }

          await waitForUiIdle();
          if (!isMountedRef.current || !navigator.onLine || lyricsQueuePausedRef.current) break;

          const nextTrack = pickNextTrack();
          if (!nextTrack) {
            if (activeWorkers === 0) break;
            // Wait briefly in case a rate-limited track is about to become eligible for retry
            if (Date.now() < cooldownUntilRef.current) {
              await waitOutCooldown();
              continue;
            }
            break;
          }

          activeWorkers++;
          try {
            const outcome = await runSilentLyricSync(nextTrack);
            if (outcome.saved) {
              savedCount++;
              adaptiveConcurrencyRef.current = Math.min(
                MAX_CONCURRENCY,
                adaptiveConcurrencyRef.current + 1
              );
              scheduleStorageRefresh();
            } else if (outcome.rateLimited) {
              const waitMs = Math.min(Math.max(outcome.retryAfterMs, 4000), 60_000);
              const until = Date.now() + waitMs;
              if (until > cooldownUntilRef.current) {
                cooldownUntilRef.current = until;
              }
              adaptiveConcurrencyRef.current = 1;
              updateLyricsQueueState({ rateLimitedUntil: cooldownUntilRef.current });
            }
          } finally {
            activeWorkers = Math.max(0, activeWorkers - 1);
          }
        }
      };

      try {
        await Promise.all(
          Array.from({ length: MAX_CONCURRENCY }, (_, idx) => runWorker(idx))
        );
        if (storageRefreshTimer) {
          clearTimeout(storageRefreshTimer);
          storageRefreshTimer = null;
        }
        if (isMountedRef.current) {
          getStorageBreakdown()
            .then((bd) => {
              if (isMountedRef.current) setStorageBreakdown(bd);
            })
            .catch(() => {});
        }
        if (isMountedRef.current) {
          const upgradedTotal = wordUpgradeCountRef.current;
          const wasUpgrading = isUpgradingWordSyncRef.current;
          if (wordUpgradeTargetIdsRef.current.size === 0 && wasUpgrading) {
            isUpgradingWordSyncRef.current = false;
            setIsUpgradingWordSync(false);
          }
          if (upgradedTotal > 0) {
            wordUpgradeCountRef.current = 0;
            showToast(
              `Upgraded ${upgradedTotal} ${upgradedTotal === 1 ? 'song' : 'songs'} with higher-sync lyrics.`
            );
          } else if (savedCount > 0) {
            showToast(
              `Saved offline lyrics for ${savedCount} ${savedCount === 1 ? 'song' : 'songs'}.`
            );
          } else if (wasUpgrading && wordUpgradeTargetIdsRef.current.size === 0) {
            showToast('No newer word-synced lyrics found for scanned songs.');
          }
        }
      } finally {
        batchAutoSyncRunningRef.current = false;
        activeQueueIdsRef.current.clear();
        if (wordUpgradeTargetIdsRef.current.size === 0 && isMountedRef.current) {
          isUpgradingWordSyncRef.current = false;
          setIsUpgradingWordSync(false);
        }
        updateLyricsQueueState({
          isSyncing: false,
          activeTrackId: null,
          activeTrackIds: [],
          rateLimitedUntil: null,
        });
        if (isMountedRef.current && navigator.onLine && !lyricsQueuePausedRef.current) {
          const stillHasPending = tracksRef.current.some((t) => {
            if (t.isSample || t.deletedAt || skippedLyricsSyncIdsRef.current.has(t.id)) {
              return false;
            }
            if (autoLyricAttemptedRef.current.has(t.id)) return false;
            if (wordUpgradeTargetIdsRef.current.has(t.id)) return true;
            return !lyricsMapRef.current[t.id];
          });
          if (stillHasPending) {
            setLyricsSyncTrigger((n) => n + 1);
          }
        }
      }
    })();
  }, [
    isLoadingLibrary,
    isOnline,
    activeTracks,
    lyricsQueuePaused,
    lyricsSyncTrigger,
    runSilentLyricSync,
    isMountedRef,
    lyricsMapRef,
    setStorageBreakdown,
    showToast,
    tracksRef,
  ]);

  const handleImportSingleLyricFile = useCallback(
    async (file: File, trackId: string) => {
      const targetTrack = tracksRef.current.find((t) => t.id === trackId);
      if (!targetTrack) return;

      if (
        /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm|zip|png|jpg|jpeg|gif|webp|pdf)$/i.test(file.name)
      ) {
        showToast(
          'Please select a lyric file (.lrc, .ttml, .yrc, .srt, .yaml, .yml, .txt, or .xml).',
          'error'
        );
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        showToast('Lyric file is too large (maximum 5 MB).', 'error');
        return;
      }

      try {
        const rawText = await file.text();
        if (!rawText.trim()) {
          showToast('The selected lyric file is empty.', 'error');
          return;
        }
        const parsed = parseLyricsFile(rawText, file.name, targetTrack.id, targetTrack.duration);
        const enriched = await enrichLyricRomanization(parsed);
        await saveLyric(enriched);
        await refreshLibraryFromDb();
        showToast(`Attached ${enriched.format.toUpperCase()} lyrics to "${targetTrack.title}".`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to parse lyric file.';
        showToast(msg, 'error');
      }
    },
    [refreshLibraryFromDb, showToast, tracksRef]
  );

  const handleBatchImportLyricFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      let matchedCount = 0;

      for (const file of fileArray) {
        if (!/\.(ttml|lrc|yrc|srt|yaml|yml|txt|xml)$/i.test(file.name)) continue;
        if (file.size > 5 * 1024 * 1024) continue;
        try {
          const rawText = await file.text();
          const probe = parseLyricsFile(rawText, file.name, '__probe__', 180);
          const matchedTrack = matchLyricToTrack(file.name, probe.metadata, activeTracks);
          if (matchedTrack) {
            const finalRec = parseLyricsFile(
              rawText,
              file.name,
              matchedTrack.id,
              matchedTrack.duration
            );
            const enriched = await enrichLyricRomanization(finalRec);
            await saveLyric(enriched);
            matchedCount++;
          }
        } catch (err) {
          console.error('Batch lyric parse error:', err);
        }
      }

      if (matchedCount > 0) {
        await refreshLibraryFromDb();
        showToast(
          `Matched and stored lyrics for ${matchedCount} ${matchedCount === 1 ? 'track' : 'tracks'}.`
        );
      } else {
        showToast(
          'No matching tracks found by ID or metadata. Attach lyrics directly from a track menu.',
          'error'
        );
      }
    },
    [activeTracks, refreshLibraryFromDb, showToast]
  );

  const handleUpdateLyricOffset = useCallback(
    async (trackId: string, offsetMs: number) => {
      const existing = lyricsMap[trackId];
      if (!existing) return;
      const updated: LyricRecord = { ...existing, offsetMs, updatedAt: Date.now() };
      setLyricsMap((prev) => ({ ...prev, [trackId]: updated }));
      await saveLyric(updated);
    },
    [lyricsMap, setLyricsMap]
  );

  const handleRemoveLyrics = useCallback(
    async (trackId: string) => {
      const removedLyric = lyricsMapRef.current[trackId];
      await deleteLyric(trackId);
      await refreshLibraryFromDb();
      showToast(
        'Lyrics removed from offline vault.',
        'info',
        removedLyric
          ? {
              label: 'Undo',
              onAction: () => {
                void saveLyric(removedLyric).then(async () => {
                  await refreshLibraryFromDb();
                  showToast('Lyrics restored.');
                });
              },
            }
          : undefined
      );
    },
    [lyricsMapRef, refreshLibraryFromDb, showToast]
  );

  const handleDeleteAllLyrics = useCallback(async () => {
    const count = Object.keys(lyricsMapRef.current).length;
    setLyricsQueuePaused(true);
    lyricsQueuePausedRef.current = true;
    autoLyricAttemptedRef.current.clear();
    romanizeCheckedRef.current.clear();
    activeQueueIdsRef.current.clear();
    rateLimitRetriesRef.current = {};
    cooldownUntilRef.current = 0;
    lyricFetchSeqRef.current = {};
    setFailedSourcesByTrack({});
    setLyricsMap({});
    updateLyricsQueueState({
      isPaused: true,
      isSyncing: false,
      activeTrackId: null,
      activeTrackIds: [],
      rateLimitedUntil: null,
      statusMap: {},
    });
    await clearAllLyrics();
    await refreshLibraryFromDb();
    showToast(
      count > 0
        ? `Deleted lyrics from all ${count} ${count === 1 ? 'song' : 'songs'}.`
        : 'No stored lyrics to delete.'
    );
  }, [lyricsMapRef, refreshLibraryFromDb, setLyricsMap, showToast]);

  const handleSaveManualLyrics = useCallback(
    async (lyric: LyricRecord) => {
      const enriched = await enrichLyricRomanization(lyric);
      await saveLyric(enriched);
      await refreshLibraryFromDb();
      showToast('Synchronized lyrics saved offline.');
    },
    [refreshLibraryFromDb, showToast]
  );

  const handleApplyLyricRecord = useCallback(
    async (lyric: LyricRecord, metaLabel?: string) => {
      await saveLyric(lyric);
      setLyricsMap((prev) => ({ ...prev, [lyric.trackId]: lyric }));
      setFailedSourcesByTrack((prev) => {
        if (!prev[lyric.trackId]) return prev;
        const next = { ...prev };
        delete next[lyric.trackId];
        return next;
      });
      updateLyricsQueueState((prev) => ({
        ...prev,
        statusMap: { ...prev.statusMap, [lyric.trackId]: 'saved' },
      }));
      await refreshLibraryFromDb();
      showToast(
        metaLabel
          ? `Saved lyrics offline (${metaLabel}).`
          : 'Selected lyric version saved offline.'
      );
    },
    [refreshLibraryFromDb, setLyricsMap, showToast]
  );

  // Upgrade previously-cached non-Latin lyrics (e.g., Japanese Kanji) with server/offline romanization
  useEffect(() => {
    if (!currentTrack || !isOnline) return;
    const existing = lyricsMap[currentTrack.id];
    if (!existing) return;
    const checkKey = `${existing.trackId}:${existing.updatedAt}`;
    if (romanizeCheckedRef.current.has(checkKey)) return;
    if (!needsServerRomanization(existing.lines)) {
      romanizeCheckedRef.current.add(checkKey);
      return;
    }

    romanizeCheckedRef.current.add(checkKey);
    let cancelled = false;
    enrichLyricRomanization(existing)
      .then(async (enriched) => {
        if (cancelled || enriched === existing) return;
        romanizeCheckedRef.current.add(`${enriched.trackId}:${enriched.updatedAt}`);
        await saveLyric(enriched);
        if (!cancelled && isMountedRef.current) {
          setLyricsMap((prev) => ({ ...prev, [enriched.trackId]: enriched }));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentTrack, isOnline, lyricsMap, isMountedRef, setLyricsMap]);

  return {
    defaultLyricsSource,
    lyricsAutoFallback,
    blockWordLyrics,
    skippedLyricsSyncIds,
    showLyricsInMediaPlayer,
    showLyricsInMediaPlayerRef,
    fetchingLyricsTrackId,
    fetchingLyricsSourceLabel,
    failedSourcesByTrack,
    setFailedSourcesByTrack,
    hasLyricsMap,
    wordUpgradeCandidateCount,
    isUpgradingWordSync,
    autoLyricAttemptedRef,
    handleSelectDefaultLyricsSource,
    handleToggleLyricsAutoFallback,
    handleToggleBlockWordLyrics,
    handleToggleSkipLyricsSync,
    handleToggleShowLyricsInMediaPlayer,
    handleFetchOnlineLyrics,
    handleToggleLyricsQueuePause,
    handleRetryMissingLyrics,
    handleUpgradeToWordSync,
    handleImportSingleLyricFile,
    handleBatchImportLyricFiles,
    handleUpdateLyricOffset,
    handleRemoveLyrics,
    handleDeleteAllLyrics,
    handleSaveManualLyrics,
    handleApplyLyricRecord,
  };
}
