import { useCallback, useEffect, useState } from 'react';
import { TrackRecord } from '../types/music';
import {
  inspectOfflineStatus,
  OfflinePrepProgress,
  OfflineStatusSnapshot,
  prepareAppForOffline,
} from '../utils/offlineCache';

interface UseOfflineSyncOptions {
  activeTracks: TrackRecord[];
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (text: string, tone?: 'info' | 'error') => void;
}

export function useOfflineSync({
  activeTracks,
  refreshLibraryFromDb,
  showToast,
}: UseOfflineSyncOptions) {
  const [offlineStatus, setOfflineStatus] = useState<OfflineStatusSnapshot>({
    isReady: false,
    swActive: false,
    swControlling: false,
    cachedShellAssets: 0,
    cachedTracksCount: 0,
    totalTracksCount: 0,
    persistedStorage: false,
    lastSyncedAt: null,
  });
  const [isCachingOffline, setIsCachingOffline] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState<OfflinePrepProgress | null>(null);

  const refreshOfflineStatus = useCallback(async (trackList: TrackRecord[]) => {
    const snap = await inspectOfflineStatus(trackList);
    setOfflineStatus(snap);
  }, []);

  useEffect(() => {
    refreshOfflineStatus(activeTracks);
  }, [activeTracks, refreshOfflineStatus]);

  useEffect(() => {
    const onSwUpdate = () => refreshOfflineStatus(activeTracks);
    window.addEventListener('echovault:sw-offline-ready', onSwUpdate);
    window.addEventListener('echovault:sw-registered', onSwUpdate);
    return () => {
      window.removeEventListener('echovault:sw-offline-ready', onSwUpdate);
      window.removeEventListener('echovault:sw-registered', onSwUpdate);
    };
  }, [activeTracks, refreshOfflineStatus]);

  const handleLoadOffline = useCallback(async () => {
    if (isCachingOffline) return;
    if (!navigator.onLine) {
      showToast('Already offline — running from cached files & IndexedDB.');
      return;
    }

    setIsCachingOffline(true);
    setOfflineProgress({
      phase: 'service-worker',
      percent: 5,
      label: 'Preparing offline package...',
    });

    try {
      const snapshot = await prepareAppForOffline(activeTracks, setOfflineProgress);
      setOfflineStatus(snapshot);
      await refreshLibraryFromDb();
      showToast(
        `EchoVault loaded offline (${snapshot.cachedShellAssets} app files & ${snapshot.cachedTracksCount} songs ready without Wi-Fi).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to prepare offline cache.';
      showToast(msg, 'error');
    } finally {
      setIsCachingOffline(false);
    }
  }, [isCachingOffline, activeTracks, refreshLibraryFromDb, showToast]);

  return {
    offlineStatus,
    isCachingOffline,
    offlineProgress,
    handleLoadOffline,
  };
}
