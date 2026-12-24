import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Menu,
  Search,
  Settings,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  BeatAnimationTrack,
  LyricRecord,
  LyricsSourceId,
  NavSection,
  RepeatMode,
  SortDirection,
  SortKey,
  SpotifyLikedTrack,
  SpotifySyncMeta,
  StorageBreakdown,
  TrackRecord,
} from './types/music';
import {
  clearAllLyrics,
  clearAllVaultData,
  deleteLyric,
  deleteTrack,
  emptyRecycleBin,
  getAllBeatAnimationIds,
  getAllLyrics,
  getAllSpotifyLikedTracks,
  getAllTracks,
  getAudioBlob,
  getBeatAnimation,
  getMetaFlag,
  getStorageBreakdown,
  purgePrebuiltDemoLibrary,
  replaceSpotifyLikedTracks,
  restoreAllTrashedTracks,
  restoreTrack,
  saveBeatAnimation,
  saveLyric,
  saveTrackWithBlob,
  setMetaFlag,
  softDeleteTrack,
  updateTrack,
} from './db/vaultDb';
import { createTrackFromFile } from './utils/audioMetadata';
import { matchLyricToTrack, parseLyricsFile } from './utils/lyricsParser';
import {
  inspectOfflineStatus,
  OfflinePrepProgress,
  OfflineStatusSnapshot,
  prepareAppForOffline,
} from './utils/offlineCache';
import {
  fetchOnlineLyricsForTrack,
  getDefaultLyricsSource,
  getLyricsAutoFallback,
  getLyricsSourceLabel,
  getPreferWordLyrics,
  saveDefaultLyricsSource,
  saveLyricsAutoFallback,
  savePreferWordLyrics,
} from './utils/onlineLyrics';
import { enrichLyricRomanization, needsServerRomanization } from './utils/romanize';
import {
  computeSpotifyVaultDiff,
  parseSpotifyExportFile,
} from './utils/spotify';
import {
  AppRouteState,
  buildPathFromRoute,
  getDocumentTitleForRoute,
  parseRouteFromPathname,
} from './utils/router';
import {
  applyThemeToDocument,
  buildPaletteFromHex,
  DynamicArtworkPalette,
  extractArtworkPalette,
  getSavedTheme,
  ThemeId,
} from './utils/themes';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { Sidebar, SidebarTab } from './components/Sidebar';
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
import {
  decodeAudioForWorker,
  precomputeBeatAnimation,
} from './utils/audioVisualizer';
import {
  getPlaybackTimeSnapshot,
  markUiInteraction,
  resetPlaybackTimeStore,
  setPlaybackTimeStore,
  updateLyricsQueueState,
  updateWaveQueueState,
  waitForUiIdle,
} from './utils/backgroundStore';
import {
  cleanupMediaSessionArtwork,
  ensurePlaybackAudioSession,
  getShowLyricsInMediaPlayer,
  saveShowLyricsInMediaPlayer,
  setMediaSessionPlaybackState,
  syncMediaSessionLyricArtwork,
  syncMediaSessionPositionState,
  updateMediaSessionMetadata,
} from './utils/mediaSession';
import { runWorkerBakeWave, runWorkerFetchLyrics } from './workers/backgroundClient';
import {
  exportAllSongsAndLyricsZip,
  importSongsAndLyricsZip,
  triggerAnchorBlobDownload,
} from './utils/vaultZip';

const AUDIO_ACCEPT = '.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm,audio/*';
const ZIP_ACCEPT = '.zip,application/zip,application/x-zip-compressed';

const SESSION_STORAGE_KEY = 'echovault_session_v1';
const COMBINE_CIRCLE_LYRICS_STORAGE_KEY = 'echovault_combine_circle_lyrics_v1';

interface SavedSession {
  queueIds: string[];
  currentTrackId: string | null;
  currentTime: number;
  wasPlaying: boolean;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  activeSection: NavSection;
  sidebarOpen?: boolean;
  sidebarTab?: SidebarTab;
  inspectorOpen?: boolean;
  inspectorMode?: 'queue' | 'lyrics';
}

function readSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SavedSession;
  } catch {
    return null;
  }
}

export default function App() {
  const isOnline = useOnlineStatus();
  const initialSession = useMemo(() => readSavedSession(), []);

  // Theme state (defaults to live Song Artwork extraction, with optional manual presets)
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => getSavedTheme());
  const [dynamicPalette, setDynamicPalette] = useState<DynamicArtworkPalette>(() =>
    buildPaletteFromHex(null)
  );
  const [combineCircleAndLyrics, setCombineCircleAndLyrics] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMBINE_CIRCLE_LYRICS_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const handleToggleCombineCircleAndLyrics = useCallback(() => {
    setCombineCircleAndLyrics((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COMBINE_CIRCLE_LYRICS_STORAGE_KEY, String(next));
      } catch {
        // Ignore private browsing storage restrictions
      }
      return next;
    });
  }, []);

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

  // Offline bundle readiness state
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

  // Online Auto-Lyrics, Multi-Source Preferences & Imported Liked Songs state
  const [defaultLyricsSource, setDefaultLyricsSource] = useState<LyricsSourceId>(() =>
    getDefaultLyricsSource()
  );
  const [lyricsAutoFallback, setLyricsAutoFallback] = useState<boolean>(() =>
    getLyricsAutoFallback()
  );
  const [preferWordLyrics, setPreferWordLyrics] = useState<boolean>(() =>
    getPreferWordLyrics()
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
  // Preloaded 60 FPS beat wave animation state
  const [waveReadyIds, setWaveReadyIds] = useState<Record<string, boolean>>({});
  const [waveQueuePaused, setWaveQueuePaused] = useState(false);
  const [wavePreloadTrigger, setWavePreloadTrigger] = useState(0);
  const [currentWaveAnimation, setCurrentWaveAnimation] = useState<BeatAnimationTrack | null>(null);
  const [spotifyTracks, setSpotifyTracks] = useState<SpotifyLikedTrack[]>([]);
  const [, setSpotifyMeta] = useState<SpotifySyncMeta | null>(null);
  const [showNotAvailableOnly, setShowNotAvailableOnly] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [zipBusyLabel, setZipBusyLabel] = useState<string | null>(null);
  const [pendingZipSave, setPendingZipSave] = useState<{
    blob: Blob;
    fileName: string;
    exportedTracks: number;
    exportedLyrics: number;
  } | null>(null);

  // Navigation & filtering (synced with browser URL via History API — zero reloads or audio interruptions)
  const initialRouteResolution = useMemo(
    () =>
      parseRouteFromPathname(
        typeof window !== 'undefined' ? window.location.pathname : '/',
        initialSession?.activeSection ?? 'songs'
      ),
    [initialSession]
  );
  const [activeSection, setActiveSection] = useState<NavSection>(
    initialRouteResolution.route.section
  );
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(
    initialRouteResolution.route.album
  );
  const [selectedArtist, setSelectedArtist] = useState<string | null>(
    initialRouteResolution.route.artist
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('addedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const mainScrollRef = useRef<HTMLElement | null>(null);

  const navigateTo = useCallback(
    (next: AppRouteState, options?: { replace?: boolean }) => {
      setActiveSection(next.section);
      setSelectedAlbum(next.album);
      setSelectedArtist(next.artist);

      const nextPath = buildPathFromRoute(next);
      if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
        if (options?.replace) {
          window.history.replaceState(null, '', nextPath);
        } else {
          window.history.pushState(null, '', nextPath);
        }
      }
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    },
    []
  );

  // Normalize initial root / fallback URL cleanly without creating a duplicate history entry
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expectedPath = buildPathFromRoute(initialRouteResolution.route);
    if (!initialRouteResolution.matchedExplicitPath && window.location.pathname !== expectedPath) {
      window.history.replaceState(null, '', expectedPath);
    }
  }, [initialRouteResolution]);

  // Support browser Back / Forward buttons without reloading or interrupting playback
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const { route } = parseRouteFromPathname(window.location.pathname, 'songs');
      setActiveSection(route.section);
      setSelectedAlbum(route.album);
      setSelectedArtist(route.artist);
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep document title in sync with current route
  useEffect(() => {
    document.title = getDocumentTitleForRoute({
      section: activeSection,
      album: selectedAlbum,
      artist: selectedArtist,
    });
  }, [activeSection, selectedAlbum, selectedArtist]);

  // Unified Left Sidebar state (Library | Lyrics | Queue in one collapsible studio rail)
  const [sidebarOpen, setSidebarOpen] = useState(initialSession?.sidebarOpen ?? true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(
    initialSession?.sidebarTab ?? 'library'
  );

  // Now Playing, Visualizer, Fullscreen Lyrics & Sync Editor modals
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
  const [toast, setToast] = useState<{
    text: string;
    tone?: 'info' | 'error';
    action?: { label: string; onAction: () => void };
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  // Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const preloadedNextRef = useRef<{ trackId: string; url: string } | null>(null);
  const plannedNextIndexRef = useRef<number>(-1);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const batchLyricInputRef = useRef<HTMLInputElement>(null);
  const singleLyricInputRef = useRef<HTMLInputElement>(null);
  const likedSongsInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const zipBusyRef = useRef(false);
  const pendingLyricTrackRef = useRef<TrackRecord | null>(null);
  const shouldAutoPlayRef = useRef(Boolean(initialSession?.wasPlaying));
  const userPausedRef = useRef(!Boolean(initialSession?.wasPlaying));
  const isTrackSwitchingRef = useRef(false);
  const lastMediaPositionSyncRef = useRef(0);
  const loadedTrackIdRef = useRef<string | null>(null);
  const pendingRestoreTimeRef = useRef<number | null>(null);
  const hasRestoredSessionRef = useRef(false);
  const autoLyricAttemptedRef = useRef<Set<string>>(new Set());
  const autoLyricInFlightRef = useRef<Set<string>>(new Set());
  const manualLyricInFlightRef = useRef<Set<string>>(new Set());
  const lyricFetchSeqRef = useRef<Record<string, number>>({});
  const romanizeCheckedRef = useRef<Set<string>>(new Set());
  const batchAutoSyncRunningRef = useRef(false);
  const lyricsQueuePausedRef = useRef(false);
  const waveAttemptedRef = useRef<Set<string>>(new Set());
  const waveBatchRunningRef = useRef(false);
  const waveQueuePausedRef = useRef(false);
  const visualizerOpenRef = useRef(false);
  const isMountedRef = useRef(true);
  const tracksRef = useRef<TrackRecord[]>([]);
  const queueRef = useRef<TrackRecord[]>([]);
  const currentIndexRef = useRef<number>(-1);
  const lyricsMapRef = useRef<Record<string, LyricRecord>>({});
  const waveReadyIdsRef = useRef<Record<string, boolean>>({});
  const defaultLyricsSourceRef = useRef<LyricsSourceId>(defaultLyricsSource);
  const lyricsAutoFallbackRef = useRef<boolean>(lyricsAutoFallback);
  const preferWordLyricsRef = useRef<boolean>(preferWordLyrics);
  const showLyricsInMediaPlayerRef = useRef<boolean>(showLyricsInMediaPlayer);

  tracksRef.current = tracks;
  queueRef.current = queue;
  currentIndexRef.current = currentIndex;
  lyricsMapRef.current = lyricsMap;
  lyricsQueuePausedRef.current = lyricsQueuePaused;
  waveQueuePausedRef.current = waveQueuePaused;
  waveReadyIdsRef.current = waveReadyIds;
  visualizerOpenRef.current = visualizerOpen || nowPlayingOpen || fullscreenLyricsOpen;
  defaultLyricsSourceRef.current = defaultLyricsSource;
  lyricsAutoFallbackRef.current = lyricsAutoFallback;
  preferWordLyricsRef.current = preferWordLyrics;
  showLyricsInMediaPlayerRef.current = showLyricsInMediaPlayer;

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
  const dynamicPaletteRef = useRef<DynamicArtworkPalette>(dynamicPalette);
  currentTrackRef.current = currentTrack;
  currentLyricRef.current = currentLyric;
  dynamicPaletteRef.current = dynamicPalette;

  // Live album-artwork color extraction whenever the playing song or its cover image changes
  useEffect(() => {
    let cancelled = false;
    const immediate = buildPaletteFromHex(currentTrack?.dominantColor);
    setDynamicPalette(immediate);

    if (!currentTrack?.artworkUrl) {
      return;
    }

    extractArtworkPalette(currentTrack.artworkUrl, currentTrack.dominantColor)
      .then((extracted) => {
        if (!cancelled) {
          setDynamicPalette(extracted);
        }
      })
      .catch(() => {
        // Fallback already applied above
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.artworkUrl, currentTrack?.dominantColor]);

  // Apply either live Song Artwork palette or chosen manual template across the whole app
  useEffect(() => {
    applyThemeToDocument(activeTheme, dynamicPalette);
  }, [activeTheme, dynamicPalette]);

  const activeTracks = useMemo(() => tracks.filter((t) => !t.deletedAt), [tracks]);
  const trashedTracks = useMemo(
    () =>
      tracks
        .filter((t) => Boolean(t.deletedAt))
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
    [tracks]
  );

  const showToast = useCallback(
    (
      text: string,
      tone: 'info' | 'error' = 'info',
      action?: { label: string; onAction: () => void }
    ) => {
      setToast({ text, tone, action });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const refreshLibraryFromDb = useCallback(async () => {
    const [
      loadedTracks,
      loadedLyrics,
      loadedSpotify,
      rawSpotifyMeta,
      breakdown,
      loadedWaveIds,
    ] = await Promise.all([
      getAllTracks(),
      getAllLyrics(),
      getAllSpotifyLikedTracks(),
      getMetaFlag('spotify_sync_meta'),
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

    let parsedMeta: SpotifySyncMeta | null = null;
    if (typeof rawSpotifyMeta === 'string' && rawSpotifyMeta) {
      try {
        parsedMeta = JSON.parse(rawSpotifyMeta) as SpotifySyncMeta;
      } catch {
        parsedMeta = null;
      }
    }

    setTracks(sortedTracks);
    setLyricsMap(lMap);
    setWaveReadyIds(wReadyMap);
    updateWaveQueueState({ readyIds: wReadyMap });
    setSpotifyTracks(loadedSpotify);
    setSpotifyMeta(parsedMeta);
    setStorageBreakdown(breakdown);
    return sortedTracks;
  }, []);

  const spotifyDiff = useMemo(
    () => computeSpotifyVaultDiff(spotifyTracks, activeTracks),
    [spotifyTracks, activeTracks]
  );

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
    [showToast, activeTracks]
  );

  // Inspect offline readiness whenever tracks load or SW registers
  const refreshOfflineStatus = useCallback(
    async (trackList: TrackRecord[]) => {
      const snap = await inspectOfflineStatus(trackList);
      setOfflineStatus(snap);
    },
    []
  );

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

  // One-tap "Load Offline" handler (caches app shell, scripts, icons, artwork + verifies all songs)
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

  // Persist playback session snapshot (exact second + playing state) across reloads & offline launches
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
          queueIds: queue.map((t) => t.id),
          currentTrackId: currentTrack?.id ?? null,
          currentTime: exactTime,
          wasPlaying: playingState,
          volume,
          isMuted,
          shuffle,
          repeatMode,
          activeSection,
          sidebarOpen,
          sidebarTab,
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
      sidebarTab,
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

  // Save playback snapshot periodically only when visible, and flush immediately on hide/unload;
  // resync UI & MediaSession accurately when returning to foreground on iPadOS.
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

  // Pre-resolve the upcoming track's IndexedDB Blob URL so iPadOS background track transitions
  // happen synchronously inside `onEnded` / Lock Screen `nexttrack` with zero async audio-session gap.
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
    if (!nextTrack) {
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

  // Sync isolated scrubber clock smoothly without re-rendering root <App>
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastEmit = 0;
    const tick = (now: number) => {
      if (!document.hidden) {
        const audio = audioRef.current;
        if (audio && !audio.paused && Number.isFinite(audio.currentTime) && now - lastEmit >= 120) {
          lastEmit = now;
          setPlaybackTimeStore(audio.currentTime);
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

  // Keep audio element volume synced
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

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

  // Keep Media Session metadata (album cover or live synchronized lyrics) synced for iPad Lock Screen,
  // Notification Center, and Control Center
  useEffect(() => {
    if (!currentTrack) {
      updateMediaSessionMetadata(null);
      return;
    }

    if (showLyricsInMediaPlayer && currentLyric && currentLyric.lines.length > 0) {
      syncMediaSessionLyricArtwork({
        track: currentTrack,
        lyric: currentLyric,
        currentTime: audioRef.current?.currentTime ?? getPlaybackTimeSnapshot(),
        enabled: true,
        palette: dynamicPalette,
      });
    } else {
      updateMediaSessionMetadata(currentTrack);
    }
  }, [
    showLyricsInMediaPlayer,
    currentTrack,
    currentLyric,
    dynamicPalette,
  ]);

  useEffect(() => {
    setMediaSessionPlaybackState(
      currentTrack ? (isPlaying ? 'playing' : 'paused') : 'none'
    );
  }, [currentTrack?.id, isPlaying]);

  const handlePlayAction = useCallback(async () => {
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
    const audio = audioRef.current;
    if (!audio) return;
    userPausedRef.current = true;
    shouldAutoPlayRef.current = false;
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

  const handleTogglePlay = useCallback(async () => {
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
  }, [queue, shuffle, currentIndex]);

  const handlePrev = useCallback(() => {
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
      syncMediaSessionPositionState(
        effectiveDuration,
        clamped,
        audio.playbackRate || 1
      );
      lastMediaPositionSyncRef.current = performance.now();
      persistSessionSnapshot({ currentTime: clamped });
    },
    [duration, persistSessionSnapshot]
  );

  const handleAudioEnded = useCallback(() => {
    const audio = audioRef.current;
    if (repeatMode === 'one' && audio) {
      userPausedRef.current = false;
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
    if (repeatMode === 'off' && !shuffle && currentIndex >= queue.length - 1) {
      userPausedRef.current = true;
      shouldAutoPlayRef.current = false;
      setIsPlaying(false);
      setMediaSessionPlaybackState('paused');
      persistSessionSnapshot({ currentTime: 0, wasPlaying: false });
      return;
    }
    handleNext();
  }, [repeatMode, shuffle, currentIndex, queue.length, duration, handleNext, persistSessionSnapshot]);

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
    registerHandler('seekbackward', (details) => {
      const offset = typeof details?.seekOffset === 'number' ? details.seekOffset : 10;
      handleSeek(Math.max(0, getPlaybackTimeSnapshot() - offset));
    });
    registerHandler('seekforward', (details) => {
      const offset = typeof details?.seekOffset === 'number' ? details.seekOffset : 10;
      handleSeek(getPlaybackTimeSnapshot() + offset);
    });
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

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        syncEditorTrack !== null
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) handleNext();
        else handleSeek(getPlaybackTimeSnapshot() + 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) handlePrev();
        else handleSeek(Math.max(0, getPlaybackTimeSnapshot() - 5));
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        setIsMuted(false);
        setVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
      } else if (e.code === 'KeyM') {
        setIsMuted((m) => !m);
      } else if (e.code === 'KeyL') {
        if (e.shiftKey && currentTrack) {
          setFullscreenLyricsOpen((v) => !v);
        } else {
          setSidebarOpen(true);
          setSidebarTab((prev) => (prev === 'lyrics' ? 'library' : 'lyrics'));
        }
      } else if (e.code === 'KeyF' && currentTrack) {
        setNowPlayingOpen((v) => !v);
      } else if (e.code === 'Escape') {
        setSettingsOpen(false);
        setFullscreenLyricsOpen(false);
        setNowPlayingOpen(false);
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleNext, handlePrev, handleSeek, currentTrack, syncEditorTrack]);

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

  const handleTogglePreferWordLyrics = useCallback((enabled: boolean) => {
    setPreferWordLyrics(enabled);
    preferWordLyricsRef.current = enabled;
    savePreferWordLyrics(enabled);
  }, []);

  const handleToggleShowLyricsInMediaPlayer = useCallback((enabled: boolean) => {
    setShowLyricsInMediaPlayer(enabled);
    showLyricsInMediaPlayerRef.current = enabled;
    saveShowLyricsInMediaPlayer(enabled);
  }, []);

  // --- Automatic Song Recognition + Multi-Source Online Lyrics (auto-saves working source as default) ---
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
        if (autoLyricInFlightRef.current.has(track.id) || manualLyricInFlightRef.current.has(track.id)) {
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
            : `${getLyricsSourceLabel(targetSource)} & backup sources`
        );
      }
      updateLyricsQueueState((prev) => ({
        ...prev,
        activeTrackId: track.id,
        statusMap: { ...prev.statusMap, [track.id]: 'syncing' },
      }));

      try {
        if (options?.silent) {
          const wRes = await runWorkerFetchLyrics(track, {
            preferredSource: targetSource,
            sourceOnly: strictSingle,
            preferWordLyrics: preferWordLyricsRef.current,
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

        let result: Awaited<ReturnType<typeof fetchOnlineLyricsForTrack>> | null = null;
        let lastErr: unknown = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            result = await fetchOnlineLyricsForTrack(track, {
              preferredSource: targetSource,
              sourceOnly: strictSingle,
              preferWordLyrics: preferWordLyricsRef.current,
            });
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
            await updateTrack(nextTrack);
            updatedTrackRecord = nextTrack;
            didUpdateTrackMeta = true;
          }
        }

        if (result.found && result.lyric) {
          await saveLyric(result.lyric);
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
          const merged = Array.from(new Set([...existing, ...(result?.triedSources ?? [targetSource])]));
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
          updateLyricsQueueState((prev) =>
            prev.activeTrackId === track.id ? { ...prev, activeTrackId: null } : prev
          );
        }
      }
    },
    [refreshLibraryFromDb, showToast]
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
      if (!t.isSample && !t.deletedAt && !lyricsMapRef.current[t.id]) {
        autoLyricAttemptedRef.current.delete(t.id);
        missingIds.push(t.id);
      }
    }
    if (missingIds.length === 0) return;
    updateLyricsQueueState((prev) => {
      const nextStatus = { ...prev.statusMap };
      for (const id of missingIds) {
        nextStatus[id] = 'pending';
      }
      return { ...prev, statusMap: nextStatus, isPaused: false };
    });
    setLyricsQueuePaused(false);
    setLyricsSyncTrigger((n) => n + 1);
  }, []);

  // Load cached 60 FPS beat wave animation for the active track
  useEffect(() => {
    const activeId = currentTrack?.id;
    if (!activeId || !waveReadyIds[activeId]) {
      setCurrentWaveAnimation(null);
      return;
    }
    let cancelled = false;
    getBeatAnimation(activeId)
      .then((anim) => {
        if (!cancelled && isMountedRef.current && currentTrackIdRef.current === activeId) {
          setCurrentWaveAnimation(anim);
        }
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) setCurrentWaveAnimation(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, waveReadyIds]);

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
  }, []);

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
              const workerAnim = await runWorkerBakeWave(
                nextTrack.id,
                decoded.ch0Buffer,
                decoded.ch1Buffer,
                decoded.sampleRate,
                decoded.duration
              ).catch(() => null);
              const anim =
                workerAnim ||
                (await (async () => {
                  const fallbackAnim = await precomputeBeatAnimation(nextTrack.id, audioBlob);
                  await saveBeatAnimation(fallbackAnim);
                  return fallbackAnim;
                })());

              if (isMountedRef.current) {
                waveReadyIdsRef.current = { ...waveReadyIdsRef.current, [nextTrack.id]: true };
                updateWaveQueueState((prev) => ({
                  ...prev,
                  readyIds: { ...prev.readyIds, [nextTrack.id]: true },
                  statusMap: { ...prev.statusMap, [nextTrack.id]: 'ready' },
                }));
                if (currentTrackIdRef.current === nextTrack.id) {
                  setWaveReadyIds((prev) => ({ ...prev, [nextTrack.id]: true }));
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
  }, [isLoadingLibrary, activeTracks, waveQueuePaused, wavePreloadTrigger, currentTrack?.id, visualizerOpen, nowPlayingOpen]);

  // Automatically search and save lyrics offline in background worker (never blocks UI scroll/animations)
  useEffect(() => {
    if (isLoadingLibrary || !isOnline || activeTracks.length === 0) return;
    if (lyricsQueuePaused) return;
    if (batchAutoSyncRunningRef.current) return;

    const hasPending = activeTracks.some(
      (t) =>
        !t.isSample &&
        !lyricsMapRef.current[t.id] &&
        !autoLyricAttemptedRef.current.has(t.id)
    );
    if (!hasPending) return;

    batchAutoSyncRunningRef.current = true;
    updateLyricsQueueState({ isSyncing: true });

    (async () => {
      let savedCount = 0;
      try {
        while (isMountedRef.current && navigator.onLine && !lyricsQueuePausedRef.current) {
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
          if (!isMountedRef.current || !navigator.onLine || lyricsQueuePausedRef.current) break;

          const nextTrack = tracksRef.current.find(
            (t) =>
              !t.isSample &&
              !t.deletedAt &&
              !lyricsMapRef.current[t.id] &&
              !autoLyricAttemptedRef.current.has(t.id)
          );
          if (!nextTrack) break;
          const ok = await handleFetchOnlineLyrics(nextTrack, { silent: true });
          if (ok) savedCount++;
          if (isMountedRef.current && navigator.onLine && !lyricsQueuePausedRef.current) {
            await new Promise((resolve) => setTimeout(resolve, 150));
          }
        }
        if (isMountedRef.current) {
          getStorageBreakdown()
            .then((bd) => {
              if (isMountedRef.current) setStorageBreakdown(bd);
            })
            .catch(() => {});
        }
        if (isMountedRef.current && savedCount > 0) {
          showToast(
            `Saved offline lyrics for ${savedCount} ${savedCount === 1 ? 'song' : 'songs'}.`
          );
        }
      } finally {
        batchAutoSyncRunningRef.current = false;
        updateLyricsQueueState({ isSyncing: false, activeTrackId: null });
      }
    })();
  }, [
    isLoadingLibrary,
    isOnline,
    activeTracks,
    lyricsQueuePaused,
    lyricsSyncTrigger,
    handleFetchOnlineLyrics,
    showToast,
  ]);

  // --- Audio & Lyrics Import Handlers ---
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
    [refreshLibraryFromDb, currentTrack, showToast]
  );

  const handleImportSingleLyricFile = useCallback(
    async (file: File, trackId: string) => {
      const targetTrack = tracksRef.current.find((t) => t.id === trackId);
      if (!targetTrack) return;

      if (/\.(mp3|wav|m4a|ogg|flac|aac|opus|webm|zip|png|jpg|jpeg|gif|webp|pdf)$/i.test(file.name)) {
        showToast(
          'Please select a lyric file (.lrc, .ttml, .yrc, .srt, .txt, or .xml).',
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
    [refreshLibraryFromDb, showToast]
  );

  const handleBatchImportLyricFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      let matchedCount = 0;

      for (const file of fileArray) {
        if (!/\.(ttml|lrc|yrc|srt|txt|xml)$/i.test(file.name)) continue;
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
    [lyricsMap]
  );

  const handleRemoveLyrics = useCallback(
    async (trackId: string) => {
      await deleteLyric(trackId);
      await refreshLibraryFromDb();
      showToast('Lyrics removed from offline vault.');
    },
    [refreshLibraryFromDb, showToast]
  );

  const handleDeleteAllLyrics = useCallback(async () => {
    const count = Object.keys(lyricsMapRef.current).length;
    setLyricsQueuePaused(true);
    lyricsQueuePausedRef.current = true;
    autoLyricAttemptedRef.current.clear();
    romanizeCheckedRef.current.clear();
    lyricFetchSeqRef.current = {};
    setFailedSourcesByTrack({});
    setLyricsMap({});
    updateLyricsQueueState({
      isPaused: true,
      isSyncing: false,
      activeTrackId: null,
      statusMap: {},
    });
    await clearAllLyrics();
    await refreshLibraryFromDb();
    showToast(
      count > 0
        ? `Deleted lyrics from all ${count} ${count === 1 ? 'song' : 'songs'}.`
        : 'No stored lyrics to delete.'
    );
  }, [refreshLibraryFromDb, showToast]);

  const handleSaveManualLyrics = useCallback(
    async (lyric: LyricRecord) => {
      const enriched = await enrichLyricRomanization(lyric);
      await saveLyric(enriched);
      await refreshLibraryFromDb();
      showToast('Synchronized lyrics saved offline.');
    },
    [refreshLibraryFromDb, showToast]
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
  }, [currentTrack, isOnline, lyricsMap]);

  // --- Playback & Library Mutations ---
  const handlePlayTrack = useCallback(
    (track: TrackRecord, contextQueue: TrackRecord[]) => {
      if (currentTrack?.id === track.id) {
        handleTogglePlay();
        return;
      }
      const nextQueue = contextQueue.length > 0 ? contextQueue : [track];
      const idx = nextQueue.findIndex((t) => t.id === track.id);
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setQueue(nextQueue);
      setCurrentIndex(idx >= 0 ? idx : 0);
    },
    [currentTrack?.id, handleTogglePlay]
  );

  const handlePlayCollection = useCallback((list: TrackRecord[], shouldShuffle = false) => {
    if (list.length === 0) return;
    const ordered = shouldShuffle ? [...list].sort(() => Math.random() - 0.5) : [...list];
    setShuffle(shouldShuffle);
    userPausedRef.current = false;
    shouldAutoPlayRef.current = true;
    loadedTrackIdRef.current = null;
    setQueue(ordered);
    setCurrentIndex(0);
  }, []);

  const handleToggleFavorite = useCallback(
    async (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      const updated: TrackRecord = { ...target, isFavorite: !target.isFavorite };
      await updateTrack(updated);
      setTracks((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
      setQueue((prev) => prev.map((t) => (t.id === trackId ? updated : t)));
    },
    [tracks]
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
      showToast(playNext ? `"${track.title}" queued to play next.` : `"${track.title}" added to queue.`);
    },
    [currentIndex, showToast]
  );

  const removeTrackFromActiveQueue = useCallback((trackId: string) => {
    const prevQueue = queueRef.current;
    const prevIndex = currentIndexRef.current;
    if (!prevQueue.some((t) => t.id === trackId)) return;

    const activeTrack = prevIndex >= 0 && prevIndex < prevQueue.length ? prevQueue[prevIndex] : null;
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
  }, []);

  const handleRestoreTrack = useCallback(
    async (trackId: string) => {
      try {
        const target = tracksRef.current.find((t) => t.id === trackId);
        const restored = await restoreTrack(trackId);
        await refreshLibraryFromDb();
        if (restored) {
          showToast(
            target ? `Restored "${target.title}" to your library.` : 'Song restored from Recycle Bin.'
          );
        }
      } catch (err) {
        console.error('Restore track error:', err);
        showToast('Could not restore song from Recycle Bin.', 'error');
      }
    },
    [refreshLibraryFromDb, showToast]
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
    [handleRestoreTrack, refreshLibraryFromDb, removeTrackFromActiveQueue, showToast]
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
    [refreshLibraryFromDb, removeTrackFromActiveQueue, showToast]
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
  }, [refreshLibraryFromDb, removeTrackFromActiveQueue, showToast]);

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
  }, [refreshLibraryFromDb, showToast]);

  const handleRequestPersistence = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      const granted = await navigator.storage.persist();
      await refreshLibraryFromDb();
      return granted;
    }
    return false;
  }, [refreshLibraryFromDb]);

  const handleSavePendingZip = useCallback(
    async (payload: { blob: Blob; fileName: string }) => {
      const nav = window.navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === 'function' && typeof nav.canShare === 'function') {
        try {
          const zipFile = new File([payload.blob], payload.fileName, {
            type: 'application/zip',
          });
          if (nav.canShare({ files: [zipFile] })) {
            await nav.share({
              files: [zipFile],
              title: payload.fileName,
            });
            setPendingZipSave(null);
            showToast(`Saved ${payload.fileName}.`);
            return;
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
          // Fall through to anchor download if share isn't allowed
        }
      }
      triggerAnchorBlobDownload(payload.blob, payload.fileName);
      setPendingZipSave(null);
      showToast(`Downloading ${payload.fileName}...`);
    },
    [showToast]
  );

  const handleExportAllZip = useCallback(async () => {
    if (zipBusyRef.current) return;
    const exportable = activeTracks.filter((t) => !t.isSample);
    if (exportable.length === 0) {
      showToast('Import songs first before exporting a ZIP backup.', 'error');
      return;
    }

    zipBusyRef.current = true;
    setPendingZipSave(null);
    setZipBusyLabel(`Preparing ${exportable.length} songs...`);
    try {
      const result = await exportAllSongsAndLyricsZip({
        tracks: exportable,
        lyricsMap: lyricsMapRef.current,
        onProgress: (p) => {
          if (isMountedRef.current) {
            setZipBusyLabel(p.detail);
          }
        },
      });
      if (isMountedRef.current) {
        if (!result.autoTriggered) {
          setPendingZipSave({
            blob: result.zipBlob,
            fileName: result.fileName,
            exportedTracks: result.exportedTracks,
            exportedLyrics: result.exportedLyrics,
          });
          showToast(`ZIP backup ready (${result.fileName}) — tap Save to Files.`);
        } else {
          showToast(
            `Exported ${result.exportedTracks} ${result.exportedTracks === 1 ? 'song' : 'songs'} and ${result.exportedLyrics} ${result.exportedLyrics === 1 ? 'lyric file' : 'lyric files'} (${result.fileName}).`,
            'info',
            {
              label: 'Save Again',
              onAction: () => {
                void handleSavePendingZip({
                  blob: result.zipBlob,
                  fileName: result.fileName,
                });
              },
            }
          );
        }
      }
    } catch (err) {
      console.error('Export ZIP error:', err);
      if (isMountedRef.current) {
        showToast(
          err instanceof Error ? err.message : 'Could not export library ZIP archive.',
          'error'
        );
      }
    } finally {
      zipBusyRef.current = false;
      if (isMountedRef.current) {
        setZipBusyLabel(null);
      }
    }
  }, [activeTracks, handleSavePendingZip, showToast]);

  const handleImportZipFile = useCallback(
    async (file: File) => {
      if (zipBusyRef.current) return;
      if (!/\.zip$/i.test(file.name) && !file.type.includes('zip')) {
        showToast('Please select a valid .zip archive.', 'error');
        return;
      }

      zipBusyRef.current = true;
      setZipBusyLabel(`Opening ${file.name}...`);
      try {
        const result = await importSongsAndLyricsZip({
          file,
          existingTracks: tracksRef.current,
          existingLyricsMap: lyricsMapRef.current,
          onProgress: (p) => {
            if (isMountedRef.current) {
              setZipBusyLabel(p.detail);
            }
          },
        });

        const updatedTracks = await refreshLibraryFromDb();
        if (!currentTrack && updatedTracks.length > 0) {
          const firstIdx = result.firstImportedTrackId
            ? updatedTracks.findIndex((t) => t.id === result.firstImportedTrackId)
            : 0;
          setQueue(updatedTracks);
          setCurrentIndex(firstIdx >= 0 ? firstIdx : 0);
        }

        if (isMountedRef.current) {
          const parts: string[] = [];
          if (result.importedTracks > 0) {
            parts.push(
              `imported ${result.importedTracks} ${result.importedTracks === 1 ? 'song' : 'songs'}`
            );
          }
          if (result.importedLyrics > 0) {
            parts.push(
              `restored ${result.importedLyrics} ${result.importedLyrics === 1 ? 'lyric file' : 'lyric files'}`
            );
          }
          if (result.skippedDuplicateTracks > 0) {
            parts.push(
              `skipped ${result.skippedDuplicateTracks} duplicate ${result.skippedDuplicateTracks === 1 ? 'song' : 'songs'}`
            );
          }
          if (parts.length > 0) {
            const summary = parts.join(', ');
            showToast(`ZIP import complete: ${summary}.`);
          } else {
            showToast('No supported audio or lyric files found inside the ZIP archive.', 'error');
          }
        }
      } catch (err) {
        console.error('Import ZIP error:', err);
        if (isMountedRef.current) {
          showToast(
            err instanceof Error ? err.message : 'Could not import ZIP archive.',
            'error'
          );
        }
      } finally {
        zipBusyRef.current = false;
        if (isMountedRef.current) {
          setZipBusyLabel(null);
        }
      }
    },
    [currentTrack, refreshLibraryFromDb, showToast]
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
    const audioFiles = files.filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(f.name)
    );
    const lyricFiles = files.filter((f) => /\.(ttml|lrc|yrc|srt|txt|xml)$/i.test(f.name));

    for (const zf of zipFiles) {
      await handleImportZipFile(zf);
    }
    if (audioFiles.length > 0) await handleImportAudioFiles(audioFiles);
    if (lyricFiles.length > 0) await handleBatchImportLyricFiles(lyricFiles);
  };

  const favoriteCount = useMemo(
    () => activeTracks.filter((t) => t.isFavorite).length,
    [activeTracks]
  );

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
      {/* Hidden File Inputs */}
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept={AUDIO_ACCEPT}
        onChange={(e) => {
          if (e.target.files) handleImportAudioFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import audio files"
      />
      <input
        ref={batchLyricInputRef}
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files) handleBatchImportLyricFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import lyric files (.lrc, .ttml, .yrc, .srt, .txt, .xml)"
      />
      <input
        ref={singleLyricInputRef}
        type="file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const target = pendingLyricTrackRef.current;
          if (f && target) handleImportSingleLyricFile(f, target.id);
          pendingLyricTrackRef.current = null;
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Attach lyric file (.lrc, .ttml, .yrc, .srt, .txt, .xml)"
      />
      <input
        ref={likedSongsInputRef}
        type="file"
        accept=".csv,.json,.txt"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportSpotifyFile(f);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import liked songs file"
      />
      <input
        ref={zipInputRef}
        type="file"
        accept={ZIP_ACCEPT}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportZipFile(f);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import songs and lyrics ZIP backup"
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
            syncMediaSessionPositionState(
              d,
              audioEl.currentTime || 0,
              audioEl.playbackRate || 1
            );
            lastMediaPositionSyncRef.current = performance.now();
          }
        }}
        onTimeUpdate={(e) => {
          const audioEl = e.currentTarget;
          setPlaybackTimeStore(audioEl.currentTime);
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
            const d = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : duration;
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
          if (isTrackSwitchingRef.current) {
            return;
          }
          // When visible on screen, recover from transient Safari decode pauses unless user paused.
          // When hidden/minimized on iPadOS, respect OS/Lock Screen/interruption pauses cleanly.
          if (
            !document.hidden &&
            !userPausedRef.current &&
            !audioEl.ended &&
            audioEl.src
          ) {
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
          activeTab={sidebarTab}
          onChangeTab={setSidebarTab}
          isDesktopOpen={sidebarOpen}
          onExpandDesktop={() => setSidebarOpen(true)}
          onCollapseDesktop={() => setSidebarOpen(false)}
          activeSection={activeSection}
          trackCount={activeTracks.length}
          favoriteCount={favoriteCount}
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
            setShowNotAvailableOnly(false);
            navigateTo({ section: sec, album: null, artist: null });
          }}
          onTriggerImportAudio={() => audioInputRef.current?.click()}
          queue={queue}
          currentIndex={currentIndex}
          currentTrack={currentTrack}
          currentLyric={currentLyric}
          preloadedAnimation={currentWaveAnimation}
          audioRef={audioRef}
          isPlaying={isPlaying}
          combineCircleAndLyrics={combineCircleAndLyrics}
          onToggleCombineCircleAndLyrics={handleToggleCombineCircleAndLyrics}
          onTogglePlay={handleTogglePlay}
          isFetchingOnlineLyrics={Boolean(
            currentTrack && fetchingLyricsTrackId === currentTrack.id
          )}
          fetchingSourceLabel={fetchingLyricsSourceLabel}
          defaultLyricsSource={defaultLyricsSource}
          failedSources={currentTrack ? failedSourcesByTrack[currentTrack.id] ?? [] : []}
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
            setQueue((prev) => {
              const copy = [...prev];
              const [item] = copy.splice(from, 1);
              copy.splice(to, 0, item);
              if (currentIndex === from) setCurrentIndex(to);
              else if (from < currentIndex && to >= currentIndex) setCurrentIndex(currentIndex - 1);
              else if (from > currentIndex && to <= currentIndex) setCurrentIndex(currentIndex + 1);
              return copy;
            });
          }}
          onRemoveQueueItem={(idx) => {
            setQueue((prev) => prev.filter((_, i) => i !== idx));
            if (idx < currentIndex) setCurrentIndex((c) => c - 1);
          }}
          onClearUpNext={() => {
            if (currentTrack) {
              setQueue([currentTrack]);
              setCurrentIndex(0);
            }
          }}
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
          onOpenNowPlaying={() => {
            setRequestedNowPlayingPane({ pane: 'lyrics', seq: Date.now() });
            setNowPlayingOpen(true);
          }}
          onOpenFullscreenLyrics={() => {
            if (currentTrack) setFullscreenLyricsOpen(true);
          }}
        />

        {/* Spacious Main Library Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-ev-bg">
          {/* Clean, Uncluttered Top Bar: Search + Settings */}
          <header className="pt-safe relative z-30 flex shrink-0 items-center justify-between gap-4 border-b border-ev-border bg-ev-bg/90 px-5 pb-3.5 backdrop-blur-md sm:px-8">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover lg:hidden"
                aria-label="Open sidebar"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="relative min-w-0 flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ev-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search songs, albums, artists..."
                  aria-label="Search offline library"
                  className="min-h-[42px] w-full rounded-xl border border-ev-border bg-ev-surface pl-10 pr-9 text-sm text-ev-text placeholder:text-ev-muted/70 focus:border-ev-accent focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-ev-muted hover:text-ev-text"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {!isOnline && (
                <div className="hidden items-center gap-1.5 text-xs font-medium text-ev-accent sm:flex">
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>Offline</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Open Settings"
                title="Settings — lyrics sources, imports, sync queues & offline mode"
                className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap shrink-0"
              >
                <Settings className="h-4 w-4 text-ev-accent" />
                <span className="hidden sm:inline">Settings</span>
              </button>
            </div>
          </header>

          {/* Scrollable Main Content Area (yields background workers during active scrolling like iOS) */}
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
                    key={`${activeSection}:${selectedAlbum ?? ''}:${selectedArtist ?? ''}`}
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
                        missingSpotifyTracks={spotifyDiff.missingTracks}
                        spotifyTotalCount={spotifyTracks.length}
                        showNotAvailableOnly={showNotAvailableOnly}
                        onToggleNotAvailable={() => setShowNotAvailableOnly((v) => !v)}
                        onTriggerImportLikedFile={() => likedSongsInputRef.current?.click()}
                        onNotify={(msg) => showToast(msg)}
                        selectedAlbum={selectedAlbum}
                        selectedArtist={selectedArtist}
                        searchQuery={searchQuery}
                        sortKey={sortKey}
                        sortDir={sortDir}
                        shuffleSeed={shuffleSeed}
                        currentTrackId={currentTrack?.id ?? null}
                        isPlaying={isPlaying}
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
                        onToggleFavorite={handleToggleFavorite}
                        onAddToQueue={handleAddToQueue}
                        onDownloadTrack={handleDownloadTrack}
                        onDeleteTrack={handleDeleteTrack}
                        onAttachLyrics={(track) => {
                          pendingLyricTrackRef.current = track;
                          singleLyricInputRef.current?.click();
                        }}
                        onFetchOnlineLyricsForTrack={(track) => {
                          void handleFetchOnlineLyrics(track);
                        }}
                        onOpenSyncEditorForTrack={(track) => {
                          if (currentTrack?.id !== track.id) {
                            handlePlayTrack(track, activeTracks);
                          }
                          setSyncEditorTrack(track);
                        }}
                        onSelectAlbum={(albumName) =>
                          navigateTo({
                            section: 'albums',
                            album: albumName,
                            artist: null,
                          })
                        }
                        onSelectArtist={(artistName) =>
                          navigateTo({
                            section: 'artists',
                            album: null,
                            artist: artistName,
                          })
                        }
                        onRestoreTrack={handleRestoreTrack}
                        onPermanentDeleteTrack={handlePermanentDeleteTrack}
                        onRestoreAllTrashed={handleRestoreAllTrashed}
                        onEmptyRecycleBin={handleEmptyRecycleBin}
                        onDeleteAllLyrics={() => {
                          void handleDeleteAllLyrics();
                        }}
                        onTriggerImportAudio={() => audioInputRef.current?.click()}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              )}
            </div>
          </main>
        </div>

      </div>

      {/* Persistent Dock Mini-Player */}
      <MiniPlayer
        track={currentTrack}
        lyric={currentLyric}
        audioRef={audioRef}
        preloadedAnimation={currentWaveAnimation}
        isPlaying={isPlaying}
        visualizerOpen={visualizerOpen}
        floatingMiniPlayerOpen={systemPipActive || floatingMiniPlayerOpen}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        inspectorOpen={sidebarOpen}
        inspectorMode={sidebarTab}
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
        onToggleFavorite={handleToggleFavorite}
        onOpenNowPlaying={() => {
          setRequestedNowPlayingPane(null);
          setNowPlayingOpen(true);
        }}
        onOpenVisualizer={() => {
          setVisualizerOpen((prev) => !prev);
        }}
        onToggleFloatingMiniPlayer={() => {
          void systemPipRef.current?.togglePip();
        }}
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
        onToggleInspector={(mode) => {
          if (window.innerWidth < 1024) {
            setRequestedNowPlayingPane((prev) => ({
              pane: mode,
              seq: (prev?.seq ?? 0) + 1,
            }));
            setNowPlayingOpen(true);
            return;
          }
          if (sidebarOpen && sidebarTab === mode) {
            setSidebarTab('library');
          } else {
            setSidebarTab(mode);
            setSidebarOpen(true);
          }
        }}
      />

      {/* Real OS-level Picture-in-Picture (floats on top of every app on iPadOS & desktop) */}
      <SystemPipLyrics
        ref={systemPipRef}
        track={currentTrack}
        lyric={currentLyric}
        audioRef={audioRef}
        palette={dynamicPalette}
        isPlaying={isPlaying}
        duration={duration}
        onSeek={handleSeek}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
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

      {/* In-app floating lyrics fallback (only opens if system PiP is blocked/unavailable) */}
      <FloatingLyricsMiniPlayer
        isOpen={
          floatingMiniPlayerOpen &&
          !systemPipActive &&
          !fullscreenLyricsOpen &&
          !nowPlayingOpen &&
          !visualizerOpen
        }
        track={currentTrack}
        lyric={currentLyric}
        audioRef={audioRef}
        isPlaying={isPlaying}
        duration={duration}
        onSeek={handleSeek}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onClose={() => setFloatingMiniPlayerOpen(false)}
        onExpandFullscreen={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      {/* Full-Screen Animated Music Circle (optionally combined with synchronized lyrics) */}
      <CircularWaveVisualizer
        isOpen={visualizerOpen}
        track={currentTrack}
        lyric={currentLyric}
        audioRef={audioRef}
        preloadedAnimation={currentWaveAnimation}
        dynamicPalette={dynamicPalette}
        isPreloadingTrack={Boolean(
          currentTrack && !waveReadyIds[currentTrack.id]
        )}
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
        onToggleFavorite={handleToggleFavorite}
        onImportLyricFile={handleImportSingleLyricFile}
        onFetchOnlineLyrics={(track, opts) => {
          void handleFetchOnlineLyrics(track, opts);
        }}
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      {/* Edge-to-Edge Fullscreen Lyrics Overlay (with extremely blurred artwork backdrop & optional Music Circle) */}
      <FullscreenLyricsOverlay
        isOpen={fullscreenLyricsOpen}
        track={currentTrack}
        lyric={currentLyric}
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
        onToggleFavorite={handleToggleFavorite}
        onImportLyricFile={handleImportSingleLyricFile}
        onFetchOnlineLyrics={(track, opts) => {
          void handleFetchOnlineLyrics(track, opts);
        }}
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
      />

      <NowPlayingOverlay
        isOpen={nowPlayingOpen}
        track={currentTrack}
        lyric={currentLyric}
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
        onToggleFavorite={handleToggleFavorite}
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
        onOpenFullscreenLyrics={() => {
          if (currentTrack) setFullscreenLyricsOpen(true);
        }}
      />

      {/* Settings Modal (Lyrics sources, imports, queues, offline cache & theme) */}
      <AnimatePresence>
        {settingsOpen && (
          <SettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            defaultLyricsSource={defaultLyricsSource}
            onSelectDefaultLyricsSource={handleSelectDefaultLyricsSource}
            lyricsAutoFallback={lyricsAutoFallback}
            onToggleLyricsAutoFallback={handleToggleLyricsAutoFallback}
            preferWordLyrics={preferWordLyrics}
            onTogglePreferWordLyrics={handleTogglePreferWordLyrics}
            onTriggerImportAudio={() => audioInputRef.current?.click()}
            onTriggerImportLyrics={() => batchLyricInputRef.current?.click()}
            onTriggerImportLiked={() => likedSongsInputRef.current?.click()}
            zipBusyLabel={zipBusyLabel}
            onExportAllZip={() => {
              void handleExportAllZip();
            }}
            onTriggerImportZip={() => zipInputRef.current?.click()}
            onOpenNotAvailableSongs={() => {
              if (activeSection !== 'songs') {
                navigateTo({ section: 'songs', album: null, artist: null });
                setShowNotAvailableOnly(true);
              } else {
                setShowNotAvailableOnly((v) => !v);
              }
            }}
            spotifyTotalCount={spotifyTracks.length}
            missingSpotifyCount={spotifyDiff.missingTracks.length}
            showNotAvailableOnly={showNotAvailableOnly && activeSection === 'songs'}
            tracks={activeTracks}
            hasLyricsMap={hasLyricsMap}
            isOnline={isOnline}
            onToggleLyricsQueuePause={handleToggleLyricsQueuePause}
            onRetryMissingLyrics={handleRetryMissingLyrics}
            onDeleteAllLyrics={() => {
              void handleDeleteAllLyrics();
            }}
            onToggleWaveQueuePause={handleToggleWaveQueuePause}
            onRetryMissingWaves={handleRetryMissingWaves}
            offlineStatus={offlineStatus}
            isCachingOffline={isCachingOffline}
            offlineProgress={offlineProgress}
            onLoadOffline={handleLoadOffline}
            onOpenOfflineStorage={() => {
              setShowNotAvailableOnly(false);
              navigateTo({ section: 'storage', album: null, artist: null });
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

      {/* Manual Sync Lyrics Editor Studio */}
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

      {/* Drag & Drop Full-Window Import Overlay */}
      <AnimatePresence>
        {isDraggingFiles && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-ev-bg/85 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.94, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 8 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="rounded-3xl border-2 border-dashed border-ev-accent bg-ev-surface/95 px-10 py-12 text-center shadow-2xl"
            >
              <Upload className="mx-auto h-10 w-10 text-ev-accent" />
              <h3 className="font-display mt-4 text-xl font-semibold text-ev-text">
                Drop Audio, Lyric, or ZIP Backup Files
              </h3>
              <p className="mt-1.5 text-sm text-ev-muted">
                Supports MP3, WAV, M4A, OGG, FLAC audio, .ttml/.lrc/.srt/.txt lyrics, and .zip backups
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ready-to-Save ZIP Banner (for iPadOS standalone PWA so user tap triggers native Share/Save without page reload) */}
      <AnimatePresence>
        {pendingZipSave && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="fixed bottom-24 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-ev-accent/40 bg-ev-surface/95 px-4 py-3 text-xs shadow-2xl backdrop-blur-xl"
          >
            <div className="min-w-0">
              <div className="font-semibold text-ev-text truncate">
                {pendingZipSave.fileName}
              </div>
              <div className="mt-0.5 text-ev-muted tabular-nums">
                {pendingZipSave.exportedTracks} songs · {pendingZipSave.exportedLyrics} lyrics ready
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleSavePendingZip({
                    blob: pendingZipSave.blob,
                    fileName: pendingZipSave.fileName,
                  });
                }}
                className="min-h-[38px] rounded-xl bg-ev-accent px-3.5 py-2 text-xs font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
              >
                Save to Files
              </button>
              <button
                type="button"
                onClick={() => setPendingZipSave(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                aria-label="Dismiss ZIP ready prompt"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Toast Feedback */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.text}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className={`fixed bottom-24 right-5 z-50 flex max-w-sm items-center gap-3 rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-red-400/35 bg-red-950/95 text-red-100'
                : 'border-ev-border bg-ev-elevated/95 text-ev-text'
            }`}
          >
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.action?.onAction;
                  setToast(null);
                  fn?.();
                }}
                className="shrink-0 rounded-lg bg-ev-accent px-2.5 py-1.5 text-[11px] font-semibold text-ev-on-accent hover:opacity-90"
              >
                {toast.action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
