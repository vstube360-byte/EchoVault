import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  LyricRecord,
  PlaylistRecord,
  RepeatMode,
  SortDirection,
  SortKey,
  StorageBreakdown,
  TrackRecord,
} from './types/music';
import {
  deletePlaylist,
  getAllBeatAnimationIds,
  getAllLyrics,
  getAllPlaylists,
  getAllTracks,
  getAudioBlob,
  getStorageBreakdown,
  purgePrebuiltDemoLibrary,
  savePlaylist,
  updateTrack,
} from './db/vaultDb';
import {
  getPlaybackTimeSnapshot,
  markUiInteraction,
  resetPlaybackTimeStore,
  setPlaybackTimeStore,
  updateWaveQueueState,
} from './utils/backgroundStore';
import {
  cleanupMediaSessionArtwork,
  ensurePlaybackAudioSession,
  setMediaSessionPlaybackState,
  syncMediaSessionLyricArtwork,
  syncMediaSessionPositionState,
  updateMediaSessionMetadata,
} from './utils/mediaSession';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useAppRouting } from './hooks/useAppRouting';
import { useLibraryActions } from './hooks/useLibraryActions';
import { useThemePreference } from './hooks/useThemePreference';
import { useOfflineSync } from './hooks/useOfflineSync';
import { useZipTransfer } from './hooks/useZipTransfer';
import { useBeatWavePreloader } from './hooks/useBeatWavePreloader';
import { useLyricsSync } from './hooks/useLyricsSync';
import { useArtworkQueue } from './hooks/useArtworkQueue';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { usePlaybackExtras } from './hooks/usePlaybackExtras';
import { useSpotifySearch } from './hooks/useSpotifySearch';
import {
  readSavedSession,
  SavedSession,
  SESSION_STORAGE_KEY,
  ToastMessage,
} from './app/constants';
import { AppHeader } from './app/AppHeader';
import { AppOverlays } from './app/AppOverlays';
import { HiddenFileInputs } from './app/HiddenFileInputs';
import { Sidebar } from './components/Sidebar';
import { RightSidebar, RightSidebarTab } from './components/RightSidebar';
import { stripWordSyncFromLyric } from './utils/onlineLyrics';
import { LibraryViews } from './components/LibraryViews';
import { StorageView } from './components/StorageView';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingOverlay } from './components/NowPlayingOverlay';
import { LyricsSyncModal } from './components/LyricsSyncModal';
import { SettingsModal } from './components/SettingsModal';
import { CircularWaveVisualizer } from './components/CircularWaveVisualizer';
import { FloatingLyricsMiniPlayer } from './components/FloatingLyricsMiniPlayer';
import { FullscreenLyricsOverlay } from './components/FullscreenLyricsOverlay';
import { SystemPipLyrics, SystemPipLyricsHandle } from './components/SystemPipLyrics';
import { RenameTrackModal } from './components/RenameTrackModal';
import { LyricsVersionsModal } from './components/LyricsVersionsModal';
import { AddToPlaylistModal } from './components/AddToPlaylistModal';
import { PlaybackExtrasMenu } from './components/PlaybackExtrasMenu';
import {
  YouTubeMusicSearchResults,
  type YouTubeMusicTrackResult,
} from './components/YouTubeMusicSearchResults';
import { YouTubeEmbedOverlay } from './components/YouTubeEmbedOverlay';
import {
  getYouTubeTimeSnapshot,
  isYouTubePlaying,
  pauseYouTubeVideo,
  playYouTubeVideo,
  seekYouTubeVideo,
  setYouTubePlaybackActive,
  setYouTubeVolume,
  stopYouTubeVideo,
} from './utils/youtubePlayer';
import { formatTrackName } from './utils/trackNameFormatter';

export default function App() {
  const isOnline = useOnlineStatus();
  const initialSession = useMemo(() => readSavedSession(), []);

  // Vault state
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [lyricsMap, setLyricsMap] = useState<Record<string, LyricRecord>>({});
  const [storageBreakdown, setStorageBreakdown] = useState<StorageBreakdown>({
    audioBytes: 0,
    artworkBytes: 0,
    lyricsBytes: 0,
    metadataBytes: 0,
    totalVaultBytes: 0,
    trackCount: 0,
    lyricCount: 0,
  });
  const [isLoadingLibrary, setIsLoadingLibrary] = useState(true);
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Navigation & filtering (synced with browser URL via History API — zero reloads or audio interruptions)
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const {
    activeSection,
    selectedAlbum,
    selectedArtist,
    selectedPlaylistId,
    navigateTo,
  } = useAppRouting(
    initialSession?.activeSection ?? 'songs',
    mainScrollRef
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('addedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Left Library Sidebar state
  const [sidebarOpen, setSidebarOpen] = useState(initialSession?.sidebarOpen ?? true);

  // Right Canvas / Art / GIF / Queue Sidebar state
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return false;
    return initialSession?.rightSidebarOpen ?? true;
  });
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>(
    initialSession?.rightSidebarTab === 'queue' ? 'queue' : 'art'
  );

  // Overlays & modals
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [requestedNowPlayingPane, setRequestedNowPlayingPane] = useState<{
    pane: 'lyrics' | 'queue';
    seq: number;
  } | null>(null);
  const [visualizerOpen, setVisualizerOpen] = useState(false);
  const [fullscreenLyricsOpen, setFullscreenLyricsOpen] = useState(false);
  const [floatingMiniPlayerOpen, setFloatingMiniPlayerOpen] = useState(false);
  const [systemPipActive, setSystemPipActive] = useState(false);
  const systemPipRef = useRef<SystemPipLyricsHandle | null>(null);
  const [syncEditorTrack, setSyncEditorTrack] = useState<TrackRecord | null>(null);
  const [renameTrack, setRenameTrack] = useState<TrackRecord | null>(null);
  const [versionsTrack, setVersionsTrack] = useState<TrackRecord | null>(null);
  const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<TrackRecord | null>(null);
  const [playbackExtrasOpen, setPlaybackExtrasOpen] = useState(false);

  // Playback engine state
  const [queue, setQueue] = useState<TrackRecord[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(
    typeof initialSession?.volume === 'number' ? initialSession.volume : 0.85
  );
  const [isMuted, setIsMuted] = useState(Boolean(initialSession?.isMuted));
  const [shuffle, setShuffle] = useState(Boolean(initialSession?.shuffle));
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(initialSession?.repeatMode ?? 'all');

  // Toast feedback & Drag overlay
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  // Core refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const preloadedNextRef = useRef<{ trackId: string; url: string } | null>(null);
  const plannedNextIndexRef = useRef<number>(-1);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const batchLyricInputRef = useRef<HTMLInputElement>(null);
  const singleLyricInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const pendingLyricTrackRef = useRef<TrackRecord | null>(null);
  const shouldAutoPlayRef = useRef(Boolean(initialSession?.wasPlaying));
  const userPausedRef = useRef(!Boolean(initialSession?.wasPlaying));
  const isTrackSwitchingRef = useRef(false);
  const lastMediaPositionSyncRef = useRef(0);
  const loadedTrackIdRef = useRef<string | null>(null);
  const pendingRestoreTimeRef = useRef<number | null>(null);
  const hasRestoredSessionRef = useRef(false);
  const isMountedRef = useRef(true);
  const tracksRef = useRef<TrackRecord[]>([]);
  const queueRef = useRef<TrackRecord[]>([]);
  const currentIndexRef = useRef<number>(-1);
  const lyricsMapRef = useRef<Record<string, LyricRecord>>({});

  tracksRef.current = tracks;
  queueRef.current = queue;
  currentIndexRef.current = currentIndex;
  lyricsMapRef.current = lyricsMap;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const currentTrackIdRef = useRef<string | null>(null);
  currentTrackIdRef.current = currentTrack?.id ?? null;
  const currentLyric = currentTrack ? lyricsMap[currentTrack.id] ?? null : null;
  const currentTrackRef = useRef<TrackRecord | null>(null);
  const currentLyricRef = useRef<LyricRecord | null>(null);
  currentTrackRef.current = currentTrack;
  currentLyricRef.current = currentLyric;

  const activeTracks = useMemo(() => tracks.filter((t) => !t.deletedAt), [tracks]);
  const trashedTracks = useMemo(
    () =>
      tracks
        .filter((t) => Boolean(t.deletedAt))
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [tracks]
  );

  const toastSeqRef = useRef(0);
  const showToast = useCallback(
    (
      text: string,
      tone: 'info' | 'error' = 'info',
      action?: { label: string; onAction: () => void }
    ) => {
      toastSeqRef.current += 1;
      setToast({ id: toastSeqRef.current, text, tone, action });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Theme & dynamic artwork palette
  const {
    activeTheme,
    setActiveTheme,
    dynamicPalette,
    dynamicPaletteRef,
    combineCircleAndLyrics,
    handleToggleCombineCircleAndLyrics,
  } = useThemePreference(currentTrack);

  // Beat wave preloader
  const {
    waveReadyIds,
    setWaveReadyIds,
    waveAttemptedRef,
    currentWaveAnimation,
    handleToggleWaveQueuePause,
    handleRetryMissingWaves,
  } = useBeatWavePreloader({
    activeTracks,
    isLoadingLibrary,
    currentTrackId: currentTrack?.id ?? null,
    visualizerOpen,
    nowPlayingOpen,
    fullscreenLyricsOpen,
    tracksRef,
    currentTrackIdRef,
    isMountedRef,
  });

  const refreshLibraryFromDb = useCallback(async () => {
    const [
      loadedTracks,
      loadedLyrics,
      loadedPlaylists,
      breakdown,
      loadedWaveIds,
    ] = await Promise.all([
      getAllTracks(),
      getAllLyrics(),
      getAllPlaylists(),
      getStorageBreakdown(),
      getAllBeatAnimationIds(),
    ]);

    const sortedTracks = [...loadedTracks].sort((a, b) => b.addedAt - a.addedAt);
    const lMap: Record<string, LyricRecord> = {};
    for (const l of loadedLyrics) {
      lMap[l.trackId] = l;
    }
    const wReadyMap: Record<string, boolean> = {};
    for (const id of loadedWaveIds) {
      wReadyMap[id] = true;
    }

    setTracks(sortedTracks);
    setLyricsMap(lMap);
    setPlaylists(loadedPlaylists);
    setWaveReadyIds(wReadyMap);
    updateWaveQueueState({ readyIds: wReadyMap });
    setStorageBreakdown(breakdown);
    return sortedTracks;
  }, [setWaveReadyIds]);

  // Offline readiness & one-tap caching
  const { offlineStatus, isCachingOffline, offlineProgress, handleLoadOffline } =
    useOfflineSync({ activeTracks, refreshLibraryFromDb, showToast });

  // Lyrics sync, sources, importers, and romanization upgrade
  const {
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
  } = useLyricsSync({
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
  });

  // ZIP backup export & import
  const {
    zipBusyLabel,
    pendingZipSave,
    setPendingZipSave,
    handleSavePendingZip,
    handleExportAllZip,
    handleImportZipFile,
  } = useZipTransfer({
    activeTracks,
    currentTrack,
    tracksRef,
    lyricsMapRef,
    isMountedRef,
    setQueue,
    setCurrentIndex,
    refreshLibraryFromDb,
    showToast,
  });

  // Spotify & YouTube Music search/resolve/download via local or remote spotDL bridge
  const spotifySearch = useSpotifySearch({
    searchQuery,
    isOnline,
    currentTrack,
    setQueue,
    setCurrentIndex,
    refreshLibraryFromDb,
    showToast,
  });

  // Initial load & session restoration
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await purgePrebuiltDemoLibrary();
        const loaded = await refreshLibraryFromDb();
        const activeLoaded = loaded.filter((t) => !t.deletedAt);
        if (mounted && activeLoaded.length > 0) {
          const saved = initialSession;
          const byId = new Map(activeLoaded.map((t) => [t.id, t]));
          const restoredQueue =
            saved?.queueIds
              ?.map((id) => byId.get(id))
              .filter((t): t is TrackRecord => Boolean(t)) ?? [];

          const finalQueue = restoredQueue.length > 0 ? restoredQueue : activeLoaded;
          const restoredIdx = saved?.currentTrackId
            ? finalQueue.findIndex((t) => t.id === saved.currentTrackId)
            : 0;
          const safeIdx = restoredIdx >= 0 ? restoredIdx : 0;

          if (saved && saved.currentTime > 0 && restoredIdx >= 0) {
            pendingRestoreTimeRef.current = saved.currentTime;
            resetPlaybackTimeStore(saved.currentTime);
          }

          if (saved?.wasPlaying && restoredIdx >= 0) {
            shouldAutoPlayRef.current = true;
            userPausedRef.current = false;
          }

          setQueue(finalQueue);
          setCurrentIndex(safeIdx);
          setDuration(finalQueue[safeIdx].duration);
        }
      } catch (err) {
        console.error('Vault init error:', err);
        if (mounted) showToast('Could not initialize offline storage.', 'error');
      } finally {
        if (mounted) {
          hasRestoredSessionRef.current = true;
          setIsLoadingLibrary(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [refreshLibraryFromDb, showToast, initialSession]);

  // Persist playback session snapshot across reloads & offline launches
  const persistSessionSnapshot = useCallback(
    (override?: { currentTime?: number; wasPlaying?: boolean }) => {
      if (!hasRestoredSessionRef.current) return;
      try {
        const audio = audioRef.current;
        const exactTime =
          typeof override?.currentTime === 'number'
            ? override.currentTime
            : pendingRestoreTimeRef.current !== null
              ? pendingRestoreTimeRef.current
              : audio && Number.isFinite(audio.currentTime)
                ? audio.currentTime
                : 0;
        const playingState =
          typeof override?.wasPlaying === 'boolean'
            ? override.wasPlaying
            : !userPausedRef.current;

        const payload: SavedSession = {
          queueIds: queue.filter((t) => t.source !== 'youtube').map((t) => t.id),
          currentTrackId:
            currentTrack && currentTrack.source !== 'youtube' ? currentTrack.id : null,
          currentTime: currentTrack?.source === 'youtube' ? 0 : exactTime,
          wasPlaying: currentTrack?.source === 'youtube' ? false : playingState,
          volume,
          isMuted,
          shuffle,
          repeatMode,
          activeSection,
          sidebarOpen,
          rightSidebarOpen,
          rightSidebarTab,
        };
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota / private mode restrictions
      }
    },
    [
      queue,
      currentTrack?.id,
      volume,
      isMuted,
      shuffle,
      repeatMode,
      activeSection,
      sidebarOpen,
      rightSidebarOpen,
      rightSidebarTab,
    ]
  );

  useEffect(() => {
    persistSessionSnapshot();
  }, [persistSessionSnapshot]);

  // Configure iPadOS / iOS native playback audio session & webkit-playsinline on mount
  useEffect(() => {
    ensurePlaybackAudioSession();
    const audio = audioRef.current;
    if (audio) {
      audio.setAttribute('webkit-playsinline', 'true');
      audio.setAttribute('playsinline', 'true');
      audio.setAttribute('x-webkit-airplay', 'allow');
    }
  }, []);

  // Periodic session flush + foreground resync on iPadOS
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (isPlaying && !document.hidden) persistSessionSnapshot();
    }, 4000);
    const onFlush = () => persistSessionSnapshot();
    const onVisibilityChange = () => {
      if (document.hidden) {
        persistSessionSnapshot();
        return;
      }
      if (currentTrackRef.current?.source === 'youtube') return;
      const audio = audioRef.current;
      if (audio && audio.src) {
        const actuallyPlaying = !audio.paused && !audio.ended;
        setIsPlaying(actuallyPlaying);
        setPlaybackTimeStore(audio.currentTime || 0);
        setMediaSessionPlaybackState(actuallyPlaying ? 'playing' : 'paused');
        const effectiveDur =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
        syncMediaSessionPositionState(effectiveDur, audio.currentTime || 0, audio.playbackRate || 1);
        lastMediaPositionSyncRef.current = performance.now();
      }
    };
    window.addEventListener('beforeunload', onFlush);
    window.addEventListener('pagehide', onFlush);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('beforeunload', onFlush);
      window.removeEventListener('pagehide', onFlush);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isPlaying, duration, persistSessionSnapshot]);

  // Pre-resolve the upcoming track's IndexedDB Blob URL for synchronous iPadOS background transitions
  useEffect(() => {
    let cancelled = false;

    const releasePreloaded = () => {
      if (preloadedNextRef.current) {
        if (preloadedNextRef.current.url !== activeObjectUrlRef.current) {
          URL.revokeObjectURL(preloadedNextRef.current.url);
        }
        preloadedNextRef.current = null;
      }
    };

    if (queue.length <= 1 || currentIndex < 0) {
      plannedNextIndexRef.current = -1;
      releasePreloaded();
      return;
    }

    let nextIdx = -1;
    if (shuffle) {
      let candidate = currentIndex;
      while (candidate === currentIndex) {
        candidate = Math.floor(Math.random() * queue.length);
      }
      nextIdx = candidate;
    } else {
      nextIdx = currentIndex < queue.length - 1 ? currentIndex + 1 : 0;
    }

    plannedNextIndexRef.current = nextIdx;
    const nextTrack = queue[nextIdx];
    if (!nextTrack || nextTrack.source === 'youtube') {
      releasePreloaded();
      return;
    }

    if (preloadedNextRef.current?.trackId === nextTrack.id) {
      return;
    }

    (async () => {
      try {
        const blob = await getAudioBlob(nextTrack.id);
        if (cancelled || !blob) return;
        releasePreloaded();
        const url = URL.createObjectURL(blob);
        preloadedNextRef.current = { trackId: nextTrack.id, url };
      } catch {
        // Fallback loader handles it if preload fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queue, currentIndex, shuffle]);

  // Keep official YouTube player volume & mute state synced with the app slider
  useEffect(() => {
    setYouTubeVolume(volume, isMuted);
  }, [volume, isMuted]);

  // Smooth playback clock store sync (supports both local <audio> and official YouTube player)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastEmit = 0;
    const tick = (now: number) => {
      if (!document.hidden && now - lastEmit >= 120) {
        if (currentTrackRef.current?.source === 'youtube') {
          lastEmit = now;
          setPlaybackTimeStore(getYouTubeTimeSnapshot());
        } else {
          const audio = audioRef.current;
          if (audio && !audio.paused && Number.isFinite(audio.currentTime)) {
            lastEmit = now;
            setPlaybackTimeStore(audio.currentTime);
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);

  // Load current track's IndexedDB Audio Blob into HTMLAudioElement
  useEffect(() => {
    let cancelled = false;
    let removeUnlockListeners: (() => void) | null = null;
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;

    if (currentTrack.source === 'youtube') {
      isTrackSwitchingRef.current = true;
      if (!audio.paused) {
        audio.pause();
      }
      loadedTrackIdRef.current = null;
      isTrackSwitchingRef.current = false;
      setYouTubePlaybackActive(true);
      resetPlaybackTimeStore(0);
      setDuration(currentTrack.duration || 0);
      setYouTubeVolume(volume, isMuted);
      return;
    }

    setYouTubePlaybackActive(false);

    if (loadedTrackIdRef.current === currentTrack.id && audio.src) {
      return;
    }

    (async () => {
      let url: string | null = null;
      if (preloadedNextRef.current?.trackId === currentTrack.id) {
        url = preloadedNextRef.current.url;
        preloadedNextRef.current = null;
      } else {
        const blob = await getAudioBlob(currentTrack.id);
        if (cancelled) return;
        if (!blob) {
          showToast(`Audio data missing for "${currentTrack.title}".`, 'error');
          setIsPlaying(false);
          return;
        }
        url = URL.createObjectURL(blob);
      }
      if (cancelled || !url) return;

      isTrackSwitchingRef.current = true;
      loadedTrackIdRef.current = currentTrack.id;

      const prevUrl = activeObjectUrlRef.current;
      activeObjectUrlRef.current = url;

      const restoreTarget = pendingRestoreTimeRef.current;
      pendingRestoreTimeRef.current = null;

      ensurePlaybackAudioSession();
      audio.src = url;
      if (prevUrl && prevUrl !== url) {
        window.setTimeout(() => URL.revokeObjectURL(prevUrl), 250);
      }

      resetPlaybackTimeStore(restoreTarget ?? 0);
      setDuration(currentTrack.duration || 0);

      if (restoreTarget !== null && restoreTarget > 0) {
        if (audio.readyState < 1) {
          await new Promise<void>((resolve) => {
            const done = () => {
              audio.removeEventListener('loadedmetadata', done);
              audio.removeEventListener('error', done);
              resolve();
            };
            audio.addEventListener('loadedmetadata', done, { once: true });
            audio.addEventListener('error', done, { once: true });
          });
        }
        if (cancelled) return;

        const actualDur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : currentTrack.duration;
        if (actualDur > 0) setDuration(actualDur);

        const clamped = Math.min(restoreTarget, Math.max(0, actualDur - 0.35));
        audio.currentTime = clamped;
        resetPlaybackTimeStore(clamped);
      }

      const effectiveDur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : currentTrack.duration || 0;
      syncMediaSessionPositionState(
        effectiveDur,
        audio.currentTime || 0,
        audio.playbackRate || 1
      );
      lastMediaPositionSyncRef.current = performance.now();

      isTrackSwitchingRef.current = false;

      if (shouldAutoPlayRef.current && !userPausedRef.current) {
        const startPlayback = async () => {
          try {
            ensurePlaybackAudioSession();
            await audio.play();
            setIsPlaying(true);
            setMediaSessionPlaybackState('playing');
            const updated: TrackRecord = {
              ...currentTrack,
              playCount: (currentTrack.playCount || 0) + 1,
              lastPlayedAt: Date.now(),
            };
            updateTrack(updated).catch(() => {});
            return true;
          } catch {
            return false;
          }
        };

        const started = await startPlayback();
        if (!started && !cancelled) {
          const resumeOnGesture = () => {
            if (removeUnlockListeners) {
              removeUnlockListeners();
              removeUnlockListeners = null;
            }
            if (!userPausedRef.current && audio.paused) {
              ensurePlaybackAudioSession();
              audio.play().then(() => setIsPlaying(true)).catch(() => {});
            }
          };
          window.addEventListener('pointerdown', resumeOnGesture, { once: true });
          window.addEventListener('keydown', resumeOnGesture, { once: true });
          removeUnlockListeners = () => {
            window.removeEventListener('pointerdown', resumeOnGesture);
            window.removeEventListener('keydown', resumeOnGesture);
          };
          setIsPlaying(false);
          showToast('Tap anywhere or press Space to resume playback.');
        }
      }
    })();

    return () => {
      cancelled = true;
      isTrackSwitchingRef.current = false;
      if (removeUnlockListeners) removeUnlockListeners();
    };
  }, [currentTrack?.id, showToast]);

  useEffect(() => {
    return () => {
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
      if (preloadedNextRef.current) {
        URL.revokeObjectURL(preloadedNextRef.current.url);
      }
      cleanupMediaSessionArtwork();
    };
  }, []);

  const effectiveCurrentLyric = useMemo(
    () => (blockWordLyrics && currentLyric ? stripWordSyncFromLyric(currentLyric) : currentLyric),
    [blockWordLyrics, currentLyric]
  );
  currentLyricRef.current = effectiveCurrentLyric;

  const handleApplyCoverArtwork = useCallback(
    async (trackId: string, artworkUrl: string, artworkBytes?: number) => {
      const existing = tracksRef.current.find((t) => t.id === trackId);
      if (!existing) return;
      const updated: TrackRecord = {
        ...existing,
        artworkUrl,
        ...(artworkBytes ? { artworkBytes } : {}),
      };
      await updateTrack(updated);
      setTracks((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setQueue((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
    },
    []
  );

  // Manual opt-in Artwork & GIFs download queue (never auto-starts)
  const {
    handleStartArtworkQueue,
    handleToggleArtworkQueuePause,
    handleRetryMissingArtwork,
  } = useArtworkQueue({
    activeTracks,
    isOnline,
    isLoadingLibrary,
    isMountedRef,
    onApplyCoverArtwork: handleApplyCoverArtwork,
    showToast,
  });

  // Media Session artwork / live lyric artwork sync
  useEffect(() => {
    if (!currentTrack) {
      updateMediaSessionMetadata(null);
      return;
    }

    if (showLyricsInMediaPlayer && effectiveCurrentLyric && effectiveCurrentLyric.lines.length > 0) {
      syncMediaSessionLyricArtwork({
        track: currentTrack,
        lyric: effectiveCurrentLyric,
        currentTime: audioRef.current?.currentTime ?? getPlaybackTimeSnapshot(),
        enabled: true,
        palette: dynamicPalette,
      });
    } else {
      updateMediaSessionMetadata(currentTrack);
    }
  }, [showLyricsInMediaPlayer, currentTrack, effectiveCurrentLyric, dynamicPalette]);

  useEffect(() => {
    setMediaSessionPlaybackState(
      currentTrack ? (isPlaying ? 'playing' : 'paused') : 'none'
    );
  }, [currentTrack?.id, isPlaying]);

  const handlePlayAction = useCallback(async () => {
    if (currentTrack?.source === 'youtube') {
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      playYouTubeVideo();
      setIsPlaying(true);
      setMediaSessionPlaybackState('playing');
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;

    ensurePlaybackAudioSession();

    if (!currentTrack && activeTracks.length > 0) {
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setQueue(activeTracks);
      setCurrentIndex(0);
      return;
    }

    if (audio.paused) {
      try {
        userPausedRef.current = false;
        shouldAutoPlayRef.current = true;
        await audio.play();
        setIsPlaying(true);
        setMediaSessionPlaybackState('playing');
        const effectiveDuration =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
        syncMediaSessionPositionState(
          effectiveDuration,
          audio.currentTime || 0,
          audio.playbackRate || 1
        );
        lastMediaPositionSyncRef.current = performance.now();
        persistSessionSnapshot({ wasPlaying: true });
      } catch {
        showToast('Playback blocked by browser. Tap Play again.', 'error');
      }
    }
  }, [currentTrack, activeTracks, duration, showToast, persistSessionSnapshot]);

  const handlePauseAction = useCallback(() => {
    userPausedRef.current = true;
    shouldAutoPlayRef.current = false;
    if (currentTrackRef.current?.source === 'youtube') {
      pauseYouTubeVideo();
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
    }
    setIsPlaying(false);
    setMediaSessionPlaybackState('paused');
    const effectiveDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    syncMediaSessionPositionState(
      effectiveDuration,
      audio.currentTime || 0,
      audio.playbackRate || 1
    );
    lastMediaPositionSyncRef.current = performance.now();
    persistSessionSnapshot({ currentTime: audio.currentTime, wasPlaying: false });
  }, [duration, persistSessionSnapshot]);

  // Playback extras: sleep timer, crossfade volume ramp, playback speed, and lazy 5-band EQ
  const {
    crossfadeSec,
    setCrossfadeSec,
    playbackSpeed,
    setPlaybackSpeed,
    eqPreset,
    setEqPreset,
    sleepMode,
    sleepRemainingSec,
    setSleepTimer,
    hasActiveExtras,
    sleepBadge,
    applyVolumeRamp,
    consumeEndOfTrackSleep,
  } = usePlaybackExtras({
    audioRef,
    volume,
    isMuted,
    isPlaying,
    repeatMode,
    currentTrackId: currentTrack?.id ?? null,
    onPause: handlePauseAction,
    showToast,
  });

  const handleTogglePlay = useCallback(async () => {
    if (currentTrack?.source === 'youtube') {
      if (isYouTubePlaying()) {
        handlePauseAction();
      } else {
        await handlePlayAction();
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;

    if (!currentTrack && activeTracks.length > 0) {
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setQueue(activeTracks);
      setCurrentIndex(0);
      return;
    }

    if (audio.paused) {
      await handlePlayAction();
    } else {
      handlePauseAction();
    }
  }, [currentTrack, activeTracks, handlePlayAction, handlePauseAction]);

  const handleNext = useCallback(() => {
    if (queue.length === 0) return;
    userPausedRef.current = false;
    shouldAutoPlayRef.current = true;

    if (queue.length === 1) {
      if (currentTrackRef.current?.source === 'youtube') {
        seekYouTubeVideo(0);
        resetPlaybackTimeStore(0);
        playYouTubeVideo();
        setIsPlaying(true);
        return;
      }
      const audio = audioRef.current;
      if (audio) {
        ensurePlaybackAudioSession();
        audio.currentTime = 0;
        resetPlaybackTimeStore(0);
        audio.play().then(() => setIsPlaying(true)).catch(() => {});
      }
      return;
    }

    let nextIdx: number;
    if (
      plannedNextIndexRef.current >= 0 &&
      plannedNextIndexRef.current < queue.length &&
      plannedNextIndexRef.current !== currentIndex
    ) {
      nextIdx = plannedNextIndexRef.current;
    } else if (shuffle) {
      nextIdx = currentIndex;
      while (nextIdx === currentIndex) {
        nextIdx = Math.floor(Math.random() * queue.length);
      }
    } else if (currentIndex < queue.length - 1) {
      nextIdx = currentIndex + 1;
    } else {
      nextIdx = 0;
    }

    const nextTrack = queue[nextIdx];
    const audio = audioRef.current;

    // Synchronous zero-gap handoff when preloaded URL is ready (essential for iPadOS background playback)
    if (audio && nextTrack && preloadedNextRef.current?.trackId === nextTrack.id) {
      const nextUrl = preloadedNextRef.current.url;
      preloadedNextRef.current = null;
      const prevUrl = activeObjectUrlRef.current;

      isTrackSwitchingRef.current = true;
      loadedTrackIdRef.current = nextTrack.id;
      activeObjectUrlRef.current = nextUrl;

      ensurePlaybackAudioSession();
      audio.src = nextUrl;
      resetPlaybackTimeStore(0);
      setDuration(nextTrack.duration || 0);
      const nextLyric = lyricsMapRef.current[nextTrack.id] ?? null;
      if (showLyricsInMediaPlayerRef.current && nextLyric && nextLyric.lines.length > 0) {
        syncMediaSessionLyricArtwork({
          track: nextTrack,
          lyric: nextLyric,
          currentTime: 0,
          enabled: true,
          palette: dynamicPaletteRef.current,
        });
      } else {
        updateMediaSessionMetadata(nextTrack);
      }
      setMediaSessionPlaybackState('playing');
      syncMediaSessionPositionState(nextTrack.duration || 0, 0, audio.playbackRate || 1);
      lastMediaPositionSyncRef.current = performance.now();

      audio
        .play()
        .then(() => {
          setIsPlaying(true);
          const updated: TrackRecord = {
            ...nextTrack,
            playCount: (nextTrack.playCount || 0) + 1,
            lastPlayedAt: Date.now(),
          };
          updateTrack(updated).catch(() => {});
        })
        .catch(() => {
          setIsPlaying(false);
          setMediaSessionPlaybackState('paused');
        })
        .finally(() => {
          isTrackSwitchingRef.current = false;
        });

      if (prevUrl && prevUrl !== nextUrl) {
        window.setTimeout(() => URL.revokeObjectURL(prevUrl), 350);
      }

      setCurrentIndex(nextIdx);
      return;
    }

    setCurrentIndex(nextIdx);
  }, [queue, shuffle, currentIndex, dynamicPaletteRef, showLyricsInMediaPlayerRef]);

  const handlePrev = useCallback(() => {
    if (currentTrackRef.current?.source === 'youtube') {
      if (getYouTubeTimeSnapshot() > 3 || queue.length === 1) {
        seekYouTubeVideo(0);
        resetPlaybackTimeStore(0);
        playYouTubeVideo();
        return;
      }
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setCurrentIndex(currentIndex > 0 ? currentIndex - 1 : queue.length - 1);
      return;
    }
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      resetPlaybackTimeStore(0);
      persistSessionSnapshot({ currentTime: 0 });
      return;
    }
    if (queue.length === 0) return;
    userPausedRef.current = false;
    shouldAutoPlayRef.current = true;
    if (queue.length === 1 && audio) {
      ensurePlaybackAudioSession();
      audio.currentTime = 0;
      resetPlaybackTimeStore(0);
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
      return;
    }
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
    } else {
      setCurrentIndex(queue.length - 1);
    }
  }, [queue.length, currentIndex, persistSessionSnapshot]);

  const handleSeek = useCallback(
    (time: number, fastSeek = false) => {
      if (currentTrackRef.current?.source === 'youtube') {
        const clamped = Math.max(0, Math.min(time, duration || time));
        seekYouTubeVideo(clamped);
        resetPlaybackTimeStore(clamped);
        syncMediaSessionPositionState(duration, clamped, 1);
        lastMediaPositionSyncRef.current = performance.now();
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      const effectiveDuration =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const clamped = Math.max(0, Math.min(time, effectiveDuration || time));
      if (fastSeek && typeof audio.fastSeek === 'function') {
        try {
          audio.fastSeek(clamped);
        } catch {
          audio.currentTime = clamped;
        }
      } else {
        audio.currentTime = clamped;
      }
      resetPlaybackTimeStore(clamped);
      if (showLyricsInMediaPlayerRef.current && currentTrackRef.current && currentLyricRef.current) {
        syncMediaSessionLyricArtwork({
          track: currentTrackRef.current,
          lyric: currentLyricRef.current,
          currentTime: clamped,
          enabled: true,
          palette: dynamicPaletteRef.current,
        });
      }
      syncMediaSessionPositionState(effectiveDuration, clamped, audio.playbackRate || 1);
      lastMediaPositionSyncRef.current = performance.now();
      persistSessionSnapshot({ currentTime: clamped });
    },
    [duration, persistSessionSnapshot, dynamicPaletteRef, showLyricsInMediaPlayerRef]
  );

  const handleAudioEnded = useCallback(() => {
    const audio = audioRef.current;
    if (consumeEndOfTrackSleep()) {
      userPausedRef.current = true;
      shouldAutoPlayRef.current = false;
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
      persistSessionSnapshot({ currentTime: 0, wasPlaying: false });
      return;
    }
    if (repeatMode === 'one') {
      userPausedRef.current = false;
      if (currentTrackRef.current?.source === 'youtube') {
        seekYouTubeVideo(0);
        resetPlaybackTimeStore(0);
        playYouTubeVideo();
        setIsPlaying(true);
        return;
      }
      if (audio) {
        ensurePlaybackAudioSession();
        audio.currentTime = 0;
        resetPlaybackTimeStore(0);
        syncMediaSessionPositionState(
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration,
          0,
          audio.playbackRate || 1
        );
        lastMediaPositionSyncRef.current = performance.now();
        audio.play().then(() => setIsPlaying(true)).catch(() => {});
        return;
      }
    }
    if (repeatMode === 'off' && !shuffle && currentIndex >= queue.length - 1) {
      userPausedRef.current = true;
      shouldAutoPlayRef.current = false;
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
      persistSessionSnapshot({ currentTime: 0, wasPlaying: false });
      return;
    }
    handleNext();
  }, [consumeEndOfTrackSleep, repeatMode, shuffle, currentIndex, queue.length, duration, handleNext, persistSessionSnapshot]);

  // Media Session Hardware/Lockscreen & iPad Notification Center Controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    const registerHandler = <K extends MediaSessionAction>(
      action: K,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported actions in older browsers
      }
    };

    registerHandler('play', () => {
      void handlePlayAction();
    });
    registerHandler('pause', () => {
      handlePauseAction();
    });
    registerHandler('previoustrack', handlePrev);
    registerHandler('nexttrack', handleNext);
    registerHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        handleSeek(details.seekTime, Boolean(details.fastSeek));
      }
    });
    // Explicitly clear seekbackward/seekforward so iPadOS/Chrome/Safari PiP windows
    // display Previous Track and Next Track controls instead of ±10s skip buttons.
    registerHandler('seekbackward', null);
    registerHandler('seekforward', null);
    registerHandler('stop', () => {
      handlePauseAction();
      handleSeek(0);
      setMediaSessionPlaybackState('none');
    });

    return () => {
      registerHandler('play', null);
      registerHandler('pause', null);
      registerHandler('previoustrack', null);
      registerHandler('nexttrack', null);
      registerHandler('seekto', null);
      registerHandler('seekbackward', null);
      registerHandler('seekforward', null);
      registerHandler('stop', null);
    };
  }, [handlePlayAction, handlePauseAction, handlePrev, handleNext, handleSeek]);

  const hasBlockingModal = Boolean(
    settingsOpen ||
      renameTrack ||
      versionsTrack ||
      addToPlaylistTrack ||
      playbackExtrasOpen ||
      syncEditorTrack
  );

  useKeyboardShortcuts({
    currentTrack,
    syncEditorTrack,
    hasBlockingModal,
    onTogglePlay: handleTogglePlay,
    onNext: handleNext,
    onPrev: handlePrev,
    onSeek: handleSeek,
    onSetIsMuted: setIsMuted,
    onSetVolume: setVolume,
    onSetFullscreenLyricsOpen: setFullscreenLyricsOpen,
    onSetNowPlayingOpen: setNowPlayingOpen,
    onSetVisualizerOpen: setVisualizerOpen,
    onSetSettingsOpen: setSettingsOpen,
    onSetMobileMenuOpen: setMobileMenuOpen,
    onCloseModals: () => {
      if (versionsTrack) {
        setVersionsTrack(null);
      } else if (renameTrack) {
        setRenameTrack(null);
      } else if (addToPlaylistTrack) {
        setAddToPlaylistTrack(null);
      } else if (playbackExtrasOpen) {
        setPlaybackExtrasOpen(false);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      }
    },
  });

  // Library CRUD, import, queue & recycle bin actions
  const {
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
  } = useLibraryActions({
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
  });

  // Offline playlist CRUD actions
  const handleCreatePlaylist = useCallback(
    async (name: string) => {
      const now = Date.now();
      const playlist: PlaylistRecord = {
        id: `pl_${now}_${Math.random().toString(36).slice(2, 8)}`,
        name: name.trim(),
        trackIds: [],
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [playlist, ...prev]);
      await savePlaylist(playlist);
      showToast(`Created playlist "${playlist.name}".`);
    },
    [showToast]
  );

  const handleCreatePlaylistWithTrack = useCallback(
    async (name: string, trackId: string) => {
      const now = Date.now();
      const playlist: PlaylistRecord = {
        id: `pl_${now}_${Math.random().toString(36).slice(2, 8)}`,
        name: name.trim(),
        trackIds: [trackId],
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [playlist, ...prev]);
      await savePlaylist(playlist);
      showToast(`Created "${playlist.name}" and added song.`);
    },
    [showToast]
  );

  const handleRenamePlaylist = useCallback(
    async (playlistId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) {
        showToast('Playlist name cannot be empty.', 'error');
        return;
      }
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return;
      const duplicate = playlists.some(
        (p) => p.id !== playlistId && p.name.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (duplicate) {
        showToast(`A playlist named "${trimmed}" already exists.`, 'error');
        return;
      }
      const updated: PlaylistRecord = { ...target, name: trimmed, updatedAt: Date.now() };
      setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? updated : p)));
      await savePlaylist(updated);
      showToast(`Renamed playlist to "${updated.name}".`);
    },
    [playlists, showToast]
  );

  const handleDeletePlaylist = useCallback(
    async (playlistId: string) => {
      const target = playlists.find((p) => p.id === playlistId);
      setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
      await deletePlaylist(playlistId);
      if (target) showToast(`Deleted playlist "${target.name}".`);
    },
    [playlists, showToast]
  );

  const handleToggleTrackInPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return;
      const exists = target.trackIds.includes(trackId);
      const nextTrackIds = exists
        ? target.trackIds.filter((id) => id !== trackId)
        : [...target.trackIds, trackId];
      const updated: PlaylistRecord = {
        ...target,
        trackIds: nextTrackIds,
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? updated : p)));
      await savePlaylist(updated);
      showToast(
        exists
          ? `Removed song from "${target.name}".`
          : `Added song to "${target.name}".`
      );
    },
    [playlists, showToast]
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target) return;
      const updated: PlaylistRecord = {
        ...target,
        trackIds: target.trackIds.filter((id) => id !== trackId),
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? updated : p)));
      await savePlaylist(updated);
    },
    [playlists]
  );

  const handleReorderPlaylistTracks = useCallback(
    async (playlistId: string, fromIdx: number, toIdx: number) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (!target || fromIdx === toIdx) return;
      const copy = [...target.trackIds];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      const updated: PlaylistRecord = {
        ...target,
        trackIds: copy,
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? updated : p)));
      await savePlaylist(updated);
    },
    [playlists]
  );

  // Drag & Drop mixed audio, lyric, or ZIP backup files anywhere in window
  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const zipFiles = files.filter(
      (f) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed'
    );
    const spotdlFiles = files.filter((f) => /\.spotdl$/i.test(f.name));
    const audioFiles = files.filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(f.name)
    );
    const lyricFiles = files.filter((f) => /\.(ttml|lrc|yrc|srt|yaml|yml|txt|xml)$/i.test(f.name));

    for (const zf of zipFiles) {
      await handleImportZipFile(zf);
    }
    for (const sf of spotdlFiles) {
      await spotifySearch.importSpotdlFile(sf);
    }
    if (audioFiles.length > 0) await handleImportAudioFiles(audioFiles);
    if (lyricFiles.length > 0) await handleBatchImportLyricFiles(lyricFiles);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingFiles) setIsDraggingFiles(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFiles(false);
      }}
      onDrop={handleDropFiles}
      className="relative flex h-full w-full flex-col overflow-hidden bg-ev-bg text-ev-text transition-colors duration-200"
    >
      <HiddenFileInputs
        audioInputRef={audioInputRef}
        batchLyricInputRef={batchLyricInputRef}
        singleLyricInputRef={singleLyricInputRef}
        zipInputRef={zipInputRef}
        pendingLyricTrackRef={pendingLyricTrackRef}
        onImportAudioFiles={handleImportAudioFiles}
        onBatchImportLyricFiles={handleBatchImportLyricFiles}
        onImportSingleLyricFile={handleImportSingleLyricFile}
        onImportZipFile={handleImportZipFile}
      />

      {/* Hidden HTML5 Audio Engine */}
      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        x-webkit-airplay="allow"
        onLoadedMetadata={(e) => {
          const audioEl = e.currentTarget;
          const d = audioEl.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
            syncMediaSessionPositionState(d, audioEl.currentTime || 0, audioEl.playbackRate || 1);
            lastMediaPositionSyncRef.current = performance.now();
          }
        }}
        onTimeUpdate={(e) => {
          const audioEl = e.currentTarget;
          setPlaybackTimeStore(audioEl.currentTime);
          const d = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
          applyVolumeRamp(audioEl.currentTime, d);
          if (showLyricsInMediaPlayerRef.current && currentTrackRef.current && currentLyricRef.current) {
            syncMediaSessionLyricArtwork({
              track: currentTrackRef.current,
              lyric: currentLyricRef.current,
              currentTime: audioEl.currentTime,
              enabled: true,
              palette: dynamicPaletteRef.current,
            });
          }
          const now = performance.now();
          if (now - lastMediaPositionSyncRef.current >= 1000) {
            syncMediaSessionPositionState(d, audioEl.currentTime, audioEl.playbackRate || 1);
            lastMediaPositionSyncRef.current = now;
          }
        }}
        onSeeked={(e) => {
          const audioEl = e.currentTarget;
          if (showLyricsInMediaPlayerRef.current && currentTrackRef.current && currentLyricRef.current) {
            syncMediaSessionLyricArtwork({
              track: currentTrackRef.current,
              lyric: currentLyricRef.current,
              currentTime: audioEl.currentTime,
              enabled: true,
              palette: dynamicPaletteRef.current,
            });
          }
        }}
        onEnded={handleAudioEnded}
        onPlay={(e) => {
          const audioEl = e.currentTarget;
          ensurePlaybackAudioSession();
          setIsPlaying(true);
          setMediaSessionPlaybackState('playing');
          const d = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
          syncMediaSessionPositionState(d, audioEl.currentTime || 0, audioEl.playbackRate || 1);
          lastMediaPositionSyncRef.current = performance.now();
          persistSessionSnapshot({ wasPlaying: true });
        }}
        onPause={(e) => {
          const audioEl = e.currentTarget;
          if (isTrackSwitchingRef.current) return;
          if (!document.hidden && !userPausedRef.current && !audioEl.ended && audioEl.src) {
            window.setTimeout(() => {
              if (
                !document.hidden &&
                !userPausedRef.current &&
                audioEl.paused &&
                !audioEl.ended &&
                !isTrackSwitchingRef.current
              ) {
                ensurePlaybackAudioSession();
                audioEl.play().catch(() => {
                  setIsPlaying(false);
                  setMediaSessionPlaybackState('paused');
                });
              }
            }, 120);
            return;
          }
          setIsPlaying(false);
          setMediaSessionPlaybackState('paused');
          const d = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
          syncMediaSessionPositionState(d, audioEl.currentTime || 0, audioEl.playbackRate || 1);
          lastMediaPositionSyncRef.current = performance.now();
          persistSessionSnapshot({ currentTime: audioEl.currentTime, wasPlaying: false });
        }}
      />

      {/* Main iPad Split-View Shell */}
      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          visualizerOpen || nowPlayingOpen || fullscreenLyricsOpen
            ? 'invisible pointer-events-none'
            : ''
        }`}
      >
        <Sidebar
          isDesktopOpen={sidebarOpen}
          onExpandDesktop={() => setSidebarOpen(true)}
          onCollapseDesktop={() => setSidebarOpen(false)}
          activeSection={activeSection}
          trackCount={activeTracks.length}
          playlistCount={playlists.length}
          trashCount={trashedTracks.length}
          totalVaultBytes={storageBreakdown.totalVaultBytes}
          activeTheme={activeTheme}
          dynamicPalette={dynamicPalette}
          onSelectTheme={setActiveTheme}
          offlineStatus={offlineStatus}
          isCachingOffline={isCachingOffline}
          offlineProgress={offlineProgress}
          isOnline={isOnline}
          onLoadOffline={handleLoadOffline}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onSelectSection={(sec) => {
            navigateTo({ section: sec, album: null, artist: null, playlistId: null });
          }}
          onTriggerImportAudio={() => audioInputRef.current?.click()}
        />

        {/* Spacious Main Library Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-ev-bg">
          <AppHeader
            searchQuery={searchQuery}
            isOnline={isOnline}
            rightSidebarOpen={rightSidebarOpen}
            onChangeSearch={setSearchQuery}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onToggleRightSidebar={() => setRightSidebarOpen((v) => !v)}
            onOpenSettings={() => setSettingsOpen(true)}
          />

          <main
            ref={mainScrollRef}
            onScrollCapture={() => markUiInteraction(380)}
            onWheelCapture={() => markUiInteraction(380)}
            onTouchMoveCapture={() => markUiInteraction(420)}
            className="ev-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-8"
          >
            <div className="mx-auto max-w-6xl pb-8">
              {isLoadingLibrary ? (
                <div className="space-y-4">
                  <div className="h-36 animate-pulse rounded-2xl bg-ev-surface" />
                  <div className="h-16 animate-pulse rounded-2xl bg-ev-surface" />
                  <div className="h-16 animate-pulse rounded-2xl bg-ev-surface" />
                  <div className="h-16 animate-pulse rounded-2xl bg-ev-surface" />
                </div>
              ) : (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`${activeSection}:${selectedAlbum ?? ''}:${selectedArtist ?? ''}:${selectedPlaylistId ?? ''}`}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.17, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {activeSection === 'storage' ? (
                      <StorageView
                        breakdown={storageBreakdown}
                        tracks={activeTracks}
                        lyricsMap={lyricsMap}
                        isOnline={isOnline}
                        offlineStatus={offlineStatus}
                        isCachingOffline={isCachingOffline}
                        offlineProgress={offlineProgress}
                        onLoadOffline={handleLoadOffline}
                        onDownloadTrack={handleDownloadTrack}
                        onDeleteTrack={handleDeleteTrack}
                        onDeleteAllLyrics={() => {
                          void handleDeleteAllLyrics();
                        }}
                        onClearAll={handleClearAllVault}
                        onRequestPersistence={handleRequestPersistence}
                        onTriggerImportAudio={() => audioInputRef.current?.click()}
                        onTriggerBatchImportLyrics={() => batchLyricInputRef.current?.click()}
                        zipBusyLabel={zipBusyLabel}
                        onExportAllZip={() => {
                          void handleExportAllZip();
                        }}
                        onTriggerImportZip={() => zipInputRef.current?.click()}
                      />
                    ) : (
                      <LibraryViews
                        section={activeSection}
                        tracks={activeTracks}
                        trashedTracks={trashedTracks}
                        lyricsMap={lyricsMap}
                        playlists={playlists}
                        selectedAlbum={selectedAlbum}
                        selectedArtist={selectedArtist}
                        selectedPlaylistId={selectedPlaylistId}
                        searchQuery={searchQuery}
                        sortKey={sortKey}
                        sortDir={sortDir}
                        shuffleSeed={shuffleSeed}
                        currentTrackId={currentTrack?.id ?? null}
                        isPlaying={isPlaying}
                        isOnline={isOnline}
                        wordUpgradeCandidateCount={wordUpgradeCandidateCount}
                        isUpgradingWordSync={isUpgradingWordSync}
                        onUpgradeToWordSync={handleUpgradeToWordSync}
                        onChangeSort={(key) => {
                          if (key === 'shuffle') {
                            setSortKey('shuffle');
                            setShuffleSeed((prev) => {
                              const next = ((prev * 1664525 + 1013904223) ^ Date.now()) >>> 0;
                              return next === prev ? (prev + 1) >>> 0 : next || 1;
                            });
                            return;
                          }
                          if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                          else {
                            setSortKey(key);
                            setSortDir(key === 'addedAt' ? 'desc' : 'asc');
                          }
                        }}
                        onPlayTrack={handlePlayTrack}
                        onPlayCollection={handlePlayCollection}
                        onAddToQueue={handleAddToQueue}
                        onAddToPlaylist={(track) => setAddToPlaylistTrack(track)}
                        onRenameTrack={(track) => setRenameTrack(track)}
                        onAutoRenameTrack={(track) => {
                          const formatted = formatTrackName(track);
                          if (!formatted.changed) {
                            showToast(`"${track.title}" is already cleanly formatted.`);
                            return;
                          }
                          const prev = {
                            title: track.title,
                            artist: track.artist,
                            album: track.album,
                          };
                          void handleRenameTrack(track.id, {
                            title: formatted.title,
                            artist: formatted.artist,
                            album: track.album,
                          }).then(() => {
                            showToast(`Renamed to "${formatted.title}".`, 'info', {
                              label: 'Undo',
                              onAction: () => {
                                void handleRenameTrack(track.id, prev).then(() => {
                                  showToast('Original name restored.');
                                });
                              },
                            });
                          });
                        }}
                        onDownloadTrack={handleDownloadTrack}
                        onDeleteTrack={handleDeleteTrack}
                        onAttachLyrics={(track) => {
                          pendingLyricTrackRef.current = track;
                          singleLyricInputRef.current?.click();
                        }}
                        onFetchOnlineLyricsForTrack={(track) => {
                          void handleFetchOnlineLyrics(track);
                        }}
                        onBrowseLyricVersions={(track) => setVersionsTrack(track)}
                        onOpenSyncEditorForTrack={(track) => {
                          if (currentTrack?.id !== track.id) {
                            handlePlayTrack(track, activeTracks);
                          }
                          setSyncEditorTrack(track);
                        }}
                        onSelectAlbum={(albumName) =>
                          navigateTo({ section: 'albums', album: albumName, artist: null, playlistId: null })
                        }
                        onSelectArtist={(artistName) =>
                          navigateTo({ section: 'artists', album: null, artist: artistName, playlistId: null })
                        }
                        onSelectPlaylist={(playlistId) =>
                          navigateTo({ section: 'playlists', album: null, artist: null, playlistId })
                        }
                        onCreatePlaylist={(name) => {
                          void handleCreatePlaylist(name);
                        }}
                        onRenamePlaylist={(playlistId, name) => {
                          void handleRenamePlaylist(playlistId, name);
                        }}
                        onDeletePlaylist={(playlistId) => {
                          void handleDeletePlaylist(playlistId);
                        }}
                        onToggleTrackInPlaylist={(playlistId, trackId) => {
                          void handleToggleTrackInPlaylist(playlistId, trackId);
                        }}
                        onRemoveTrackFromPlaylist={(playlistId, trackId) => {
                          void handleRemoveTrackFromPlaylist(playlistId, trackId);
                        }}
                        onReorderPlaylistTracks={(playlistId, fromIdx, toIdx) => {
                          void handleReorderPlaylistTracks(playlistId, fromIdx, toIdx);
                        }}
                        onRestoreTrack={handleRestoreTrack}
                        onPermanentDeleteTrack={handlePermanentDeleteTrack}
                        onRestoreAllTrashed={handleRestoreAllTrashed}
                        onEmptyRecycleBin={handleEmptyRecycleBin}
                        onDeleteAllLyrics={() => {
                          void handleDeleteAllLyrics();
                        }}
                        onTriggerImportAudio={() => audioInputRef.current?.click()}
                        spotifySearch={spotifySearch}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              )}

              {activeSection !== 'trash' && activeSection !== 'storage' && (
                <YouTubeMusicSearchResults
                  query={searchQuery}
                  libraryTracks={activeTracks}
                  isOnline={isOnline}
                  activeTrackId={
                    currentTrack?.source === 'youtube' ? currentTrack.youtubeVideoId ?? null : null
                  }
                  isPlaying={isPlaying}
                  onPlayTrack={(ytTrack: YouTubeMusicTrackResult) => {
                    const trackId = `yt_${ytTrack.id}`;
                    const trackRecord: TrackRecord = {
                      id: trackId,
                      title: ytTrack.title,
                      artist: ytTrack.artists.join(', ') || 'Unknown Artist',
                      album: ytTrack.album || 'YouTube Music',
                      duration: ytTrack.durationSec || 0,
                      format: 'YT MUSIC',
                      mimeType: 'video/youtube',
                      fileSize: 0,
                      fileName: ytTrack.title,
                      artworkUrl: ytTrack.artworkUrl || ytTrack.thumbUrl || undefined,
                      dominantColor: '#1f2937',
                      addedAt: Date.now(),
                      playCount: 0,
                      source: 'youtube',
                      youtubeVideoId: ytTrack.id,
                      youtubeMusicUrl: ytTrack.musicUrl,
                    };

                    userPausedRef.current = false;
                    shouldAutoPlayRef.current = true;
                    const existingIdx = queueRef.current.findIndex((t) => t.id === trackId);
                    if (existingIdx >= 0) {
                      if (currentTrackRef.current?.id === trackId) {
                        playYouTubeVideo();
                        setIsPlaying(true);
                      } else {
                        setCurrentIndex(existingIdx);
                      }
                    } else {
                      const nextQueue = [...queueRef.current, trackRecord];
                      setQueue(nextQueue);
                      setCurrentIndex(nextQueue.length - 1);
                    }
                    if (!lyricsMapRef.current[trackId]) {
                      void handleFetchOnlineLyrics(trackRecord, { silent: true });
                    }
                  }}
                  onStopTrack={() => {
                    handlePauseAction();
                  }}
                />
              )}
            </div>
          </main>
        </div>

        {/* Dedicated Right Sidebar — Canvas/Art/GIFs & Queue */}
        <RightSidebar
          isOpen={rightSidebarOpen}
          activeTab={rightSidebarTab}
          onChangeTab={setRightSidebarTab}
          onClose={() => setRightSidebarOpen(false)}
          isOnline={isOnline}
          queue={queue}
          currentIndex={currentIndex}
          currentTrack={currentTrack}
          isPlaying={isPlaying}
          onTogglePlay={handleTogglePlay}
          onJumpToQueueIndex={(idx) => {
            userPausedRef.current = false;
            shouldAutoPlayRef.current = true;
            if (idx === currentIndex && audioRef.current) {
              ensurePlaybackAudioSession();
              audioRef.current.currentTime = 0;
              audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
              return;
            }
            setCurrentIndex(idx);
          }}
          onMoveQueueItem={(from, to) => {
            const prev = queueRef.current;
            if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) {
              return;
            }
            const copy = [...prev];
            const [item] = copy.splice(from, 1);
            copy.splice(to, 0, item);
            const cur = currentIndexRef.current;
            let nextIdx = cur;
            if (cur === from) nextIdx = to;
            else if (from < cur && to >= cur) nextIdx = cur - 1;
            else if (from > cur && to <= cur) nextIdx = cur + 1;
            setQueue(copy);
            if (nextIdx !== cur) setCurrentIndex(nextIdx);
          }}
          onRemoveQueueItem={(idx) => {
            const prev = queueRef.current;
            if (idx < 0 || idx >= prev.length) return;
            setQueue(prev.filter((_, i) => i !== idx));
            if (idx < currentIndexRef.current) setCurrentIndex(currentIndexRef.current - 1);
          }}
          onClearUpNext={() => {
            if (currentTrack) {
              setQueue([currentTrack]);
              setCurrentIndex(0);
            }
          }}
          onApplyCoverArtwork={handleApplyCoverArtwork}
          onNotify={showToast}
        />
      </div>

      {/* Persistent Dock Mini-Player */}
      <MiniPlayer
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        audioRef={audioRef}
        preloadedAnimation={currentWaveAnimation}
        isPlaying={isPlaying}
        visualizerOpen={visualizerOpen}
        floatingMiniPlayerOpen={systemPipActive || floatingMiniPlayerOpen}
        pauseLyricsAnimation={
          fullscreenLyricsOpen ||
          nowPlayingOpen ||
          visualizerOpen ||
          systemPipActive ||
          floatingMiniPlayerOpen
        }
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        inspectorOpen={rightSidebarOpen}
        inspectorMode={rightSidebarTab === 'queue' ? 'queue' : 'library'}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={(v) => {
          setIsMuted(false);
          setVolume(v);
        }}
        onToggleMute={() => setIsMuted((m) => !m)}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        hasActiveExtras={hasActiveExtras}
        sleepBadge={sleepBadge}
        onOpenPlaybackExtras={() => setPlaybackExtrasOpen(true)}
        onOpenNowPlaying={() => {
          setRequestedNowPlayingPane(null);
          setNowPlayingOpen(true);
        }}
        onOpenVisualizer={() => setVisualizerOpen((prev) => !prev)}
        onToggleFloatingMiniPlayer={() => {
          void systemPipRef.current?.togglePip();
        }}
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
        onToggleInspector={(mode) => {
          if (rightSidebarOpen && rightSidebarTab === mode) {
            setRightSidebarOpen(false);
          } else {
            setRightSidebarTab(mode);
            setRightSidebarOpen(true);
          }
        }}
      />

      {/* Real OS-level Picture-in-Picture (floats on top of every app on iPadOS & desktop) */}
      <SystemPipLyrics
        ref={systemPipRef}
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        audioRef={audioRef}
        palette={dynamicPalette}
        isPlaying={isPlaying}
        duration={duration}
        shuffle={shuffle}
        repeatMode={repeatMode}
        onSeek={handleSeek}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onExpandFullscreen={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
        onActiveChange={(active) => {
          setSystemPipActive(active);
          if (active) setFloatingMiniPlayerOpen(false);
        }}
        onPipError={(msg) => {
          showToast(msg, 'error');
          setFloatingMiniPlayerOpen(true);
        }}
      />

      {/* In-app floating lyrics fallback */}
      <FloatingLyricsMiniPlayer
        isOpen={
          floatingMiniPlayerOpen &&
          !systemPipActive &&
          !fullscreenLyricsOpen &&
          !nowPlayingOpen &&
          !visualizerOpen
        }
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        audioRef={audioRef}
        isPlaying={isPlaying}
        duration={duration}
        shuffle={shuffle}
        repeatMode={repeatMode}
        onSeek={handleSeek}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onClose={() => setFloatingMiniPlayerOpen(false)}
        onExpandFullscreen={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      {/* Full-Screen Animated Music Circle */}
      <CircularWaveVisualizer
        isOpen={visualizerOpen}
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        audioRef={audioRef}
        preloadedAnimation={currentWaveAnimation}
        dynamicPalette={dynamicPalette}
        isPreloadingTrack={Boolean(currentTrack && !waveReadyIds[currentTrack.id])}
        isPlaying={isPlaying}
        duration={duration}
        combineCircleAndLyrics={combineCircleAndLyrics}
        onToggleCombineCircleAndLyrics={handleToggleCombineCircleAndLyrics}
        isFetchingOnlineLyrics={Boolean(
          currentTrack && fetchingLyricsTrackId === currentTrack.id
        )}
        fetchingSourceLabel={fetchingLyricsSourceLabel}
        defaultLyricsSource={defaultLyricsSource}
        failedSources={currentTrack ? failedSourcesByTrack[currentTrack.id] ?? [] : []}
        onClose={() => setVisualizerOpen(false)}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onImportLyricFile={handleImportSingleLyricFile}
        onFetchOnlineLyrics={(track, opts) => {
          void handleFetchOnlineLyrics(track, opts);
        }}
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
        onOpenVersionsModal={() => {
          if (currentTrack) setVersionsTrack(currentTrack);
        }}
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      {/* Edge-to-Edge Fullscreen Lyrics Overlay */}
      <FullscreenLyricsOverlay
        isOpen={fullscreenLyricsOpen}
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        audioRef={audioRef}
        preloadedAnimation={currentWaveAnimation}
        dynamicPalette={dynamicPalette}
        isPlaying={isPlaying}
        duration={duration}
        combineCircleAndLyrics={combineCircleAndLyrics}
        onToggleCombineCircleAndLyrics={handleToggleCombineCircleAndLyrics}
        isFetchingOnlineLyrics={Boolean(
          currentTrack && fetchingLyricsTrackId === currentTrack.id
        )}
        fetchingSourceLabel={fetchingLyricsSourceLabel}
        defaultLyricsSource={defaultLyricsSource}
        failedSources={currentTrack ? failedSourcesByTrack[currentTrack.id] ?? [] : []}
        onClose={() => setFullscreenLyricsOpen(false)}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onImportLyricFile={handleImportSingleLyricFile}
        onFetchOnlineLyrics={(track, opts) => {
          void handleFetchOnlineLyrics(track, opts);
        }}
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
        onOpenVersionsModal={() => {
          if (currentTrack) setVersionsTrack(currentTrack);
        }}
      />

      <NowPlayingOverlay
        isOpen={nowPlayingOpen}
        track={currentTrack}
        lyric={effectiveCurrentLyric}
        dynamicPalette={dynamicPalette}
        queue={queue}
        currentIndex={currentIndex}
        isPlaying={isPlaying}
        audioRef={audioRef}
        isFetchingOnlineLyrics={Boolean(
          currentTrack && fetchingLyricsTrackId === currentTrack.id
        )}
        fetchingSourceLabel={fetchingLyricsSourceLabel}
        defaultLyricsSource={defaultLyricsSource}
        failedSources={currentTrack ? failedSourcesByTrack[currentTrack.id] ?? [] : []}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        requestedPane={requestedNowPlayingPane}
        onClose={() => setNowPlayingOpen(false)}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onVolumeChange={(v) => {
          setIsMuted(false);
          setVolume(v);
        }}
        onToggleMute={() => setIsMuted((m) => !m)}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeatMode((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        hasActiveExtras={hasActiveExtras}
        onOpenPlaybackExtras={() => setPlaybackExtrasOpen(true)}
        onRenameTrack={(track) => setRenameTrack(track)}
        onJumpToQueueIndex={(idx) => {
          userPausedRef.current = false;
          shouldAutoPlayRef.current = true;
          if (idx === currentIndex && audioRef.current) {
            audioRef.current.currentTime = 0;
            audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
            return;
          }
          setCurrentIndex(idx);
        }}
        onImportLyricFile={handleImportSingleLyricFile}
        onFetchOnlineLyrics={(track, opts) => {
          void handleFetchOnlineLyrics(track, opts);
        }}
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
        onOpenVersionsModal={() => {
          if (currentTrack) setVersionsTrack(currentTrack);
        }}
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      <YouTubeEmbedOverlay
        videoId={currentTrack?.source === 'youtube' ? currentTrack.youtubeVideoId ?? null : null}
        title={currentTrack?.title ?? ''}
        musicUrl={currentTrack?.youtubeMusicUrl}
        autoplay={!userPausedRef.current}
        callbacks={{
          onPlaying: () => {
            userPausedRef.current = false;
            setIsPlaying(true);
            setMediaSessionPlaybackState('playing');
          },
          onPaused: () => {
            setIsPlaying(false);
            setMediaSessionPlaybackState('paused');
          },
          onEnded: () => {
            handleAudioEnded();
          },
          onDuration: (d) => {
            if (Number.isFinite(d) && d > 0) setDuration(d);
          },
          onError: () => {
            showToast('This YouTube Music track cannot be embedded here.', 'error');
            setIsPlaying(false);
          },
        }}
        onClose={() => {
          stopYouTubeVideo();
          setYouTubePlaybackActive(false);
          userPausedRef.current = true;
          shouldAutoPlayRef.current = false;
          setIsPlaying(false);
          setMediaSessionPlaybackState('paused');
          resetPlaybackTimeStore(0);
          const closingId = currentTrackRef.current?.id;
          if (closingId) {
            const nextQueue = queueRef.current.filter((t) => t.id !== closingId);
            setQueue(nextQueue);
            setCurrentIndex(nextQueue.length > 0 ? Math.max(0, Math.min(currentIndex - 1, nextQueue.length - 1)) : -1);
          }
        }}
      />

      <AnimatePresence>
        {settingsOpen && (
          <SettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            defaultLyricsSource={defaultLyricsSource}
            onSelectDefaultLyricsSource={handleSelectDefaultLyricsSource}
            lyricsAutoFallback={lyricsAutoFallback}
            onToggleLyricsAutoFallback={handleToggleLyricsAutoFallback}
            blockWordLyrics={blockWordLyrics}
            onToggleBlockWordLyrics={handleToggleBlockWordLyrics}
            skippedLyricsSyncIds={skippedLyricsSyncIds}
            currentTrackId={currentTrack?.id ?? null}
            onToggleSkipLyricsSync={handleToggleSkipLyricsSync}
            onTriggerImportAudio={() => audioInputRef.current?.click()}
            onTriggerImportLyrics={() => batchLyricInputRef.current?.click()}
            zipBusyLabel={zipBusyLabel}
            onExportAllZip={() => {
              void handleExportAllZip();
            }}
            onTriggerImportZip={() => zipInputRef.current?.click()}
            tracks={activeTracks}
            hasLyricsMap={hasLyricsMap}
            isOnline={isOnline}
            wordUpgradeCandidateCount={wordUpgradeCandidateCount}
            isUpgradingWordSync={isUpgradingWordSync}
            onToggleLyricsQueuePause={handleToggleLyricsQueuePause}
            onRetryMissingLyrics={handleRetryMissingLyrics}
            onUpgradeToWordSync={handleUpgradeToWordSync}
            onDeleteAllLyrics={() => {
              void handleDeleteAllLyrics();
            }}
            onStartArtworkQueue={handleStartArtworkQueue}
            onToggleArtworkQueuePause={handleToggleArtworkQueuePause}
            onRetryMissingArtwork={handleRetryMissingArtwork}
            onToggleWaveQueuePause={handleToggleWaveQueuePause}
            onRetryMissingWaves={handleRetryMissingWaves}
            offlineStatus={offlineStatus}
            isCachingOffline={isCachingOffline}
            offlineProgress={offlineProgress}
            onLoadOffline={handleLoadOffline}
            onOpenOfflineStorage={() => {
              navigateTo({ section: 'storage', album: null, artist: null, playlistId: null });
            }}
            activeTheme={activeTheme}
            dynamicPalette={dynamicPalette}
            onSelectTheme={setActiveTheme}
            combineCircleAndLyrics={combineCircleAndLyrics}
            onToggleCombineCircleAndLyrics={handleToggleCombineCircleAndLyrics}
            showLyricsInMediaPlayer={showLyricsInMediaPlayer}
            onToggleShowLyricsInMediaPlayer={handleToggleShowLyricsInMediaPlayer}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {syncEditorTrack && (
          <LyricsSyncModal
            key={syncEditorTrack.id}
            isOpen={true}
            track={syncEditorTrack}
            existingLyric={lyricsMap[syncEditorTrack.id] ?? null}
            isCurrentTrack={currentTrack?.id === syncEditorTrack.id}
            isPlaying={currentTrack?.id === syncEditorTrack.id && isPlaying}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onSaveLyrics={handleSaveManualLyrics}
            onClose={() => setSyncEditorTrack(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {renameTrack && (
          <RenameTrackModal
            key={renameTrack.id}
            track={renameTrack}
            onSave={handleRenameTrack}
            onClose={() => setRenameTrack(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {versionsTrack && (
          <LyricsVersionsModal
            key={versionsTrack.id}
            track={versionsTrack}
            currentLyric={lyricsMap[versionsTrack.id]}
            onApplyLyric={async (lyric, metaLabel) => {
              await handleApplyLyricRecord(lyric, metaLabel);
            }}
            onNotify={(message, type) =>
              showToast(message, type === 'error' ? 'error' : 'info')
            }
            onClose={() => setVersionsTrack(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {addToPlaylistTrack && (
          <AddToPlaylistModal
            key={addToPlaylistTrack.id}
            track={addToPlaylistTrack}
            playlists={playlists}
            onToggleTrackInPlaylist={(playlistId, trackId) => {
              void handleToggleTrackInPlaylist(playlistId, trackId);
            }}
            onCreatePlaylistWithTrack={(name, trackId) => {
              void handleCreatePlaylistWithTrack(name, trackId);
            }}
            onClose={() => setAddToPlaylistTrack(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {playbackExtrasOpen && (
          <PlaybackExtrasMenu
            crossfadeSec={crossfadeSec}
            onChangeCrossfade={setCrossfadeSec}
            playbackSpeed={playbackSpeed}
            onChangeSpeed={setPlaybackSpeed}
            eqPreset={eqPreset}
            onChangeEq={setEqPreset}
            sleepMode={sleepMode}
            sleepRemainingSec={sleepRemainingSec}
            onChangeSleep={setSleepTimer}
            onClose={() => setPlaybackExtrasOpen(false)}
          />
        )}
      </AnimatePresence>

      <AppOverlays
        isDraggingFiles={isDraggingFiles}
        pendingZipSave={pendingZipSave}
        toast={toast}
        onSavePendingZip={(payload) => {
          void handleSavePendingZip(payload);
        }}
        onDismissPendingZip={() => setPendingZipSave(null)}
        onDismissToast={() => setToast(null)}
      />
    </div>
  );
}
