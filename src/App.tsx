import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FileText,
  Menu,
  Search,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  LyricLine,
  LyricRecord,
  NavSection,
  PlaylistRecord,
  RepeatMode,
  SortDirection,
  SortKey,
  StorageBreakdown,
  TrackRecord,
} from './types/music';
import {
  clearAllVaultData,
  deleteLyric,
  deletePlaylist,
  deleteTrack,
  getAllLyrics,
  getAllPlaylists,
  getAllTracks,
  getAudioBlob,
  getStorageBreakdown,
  saveLyric,
  savePlaylist,
  saveTrackWithBlob,
  updateTrack,
} from './db/vaultDb';
import { createTrackFromFile } from './utils/audioMetadata';
import { prepareAudioForAiSync } from './utils/audioPrep';
import { matchLyricToTrack, parseLyricsFile } from './utils/lyricsParser';
import {
  inspectOfflineStatus,
  OfflinePrepProgress,
  OfflineStatusSnapshot,
  prepareAppForOffline,
} from './utils/offlineCache';
import { seedDemoLibrary } from './utils/sampleLibrary';
import {
  AppRouteState,
  buildPathFromRoute,
  getDocumentTitleForRoute,
  parseRouteFromPathname,
} from './utils/router';
import { applyThemeToDocument, getSavedTheme, ThemeId } from './utils/themes';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { Sidebar } from './components/Sidebar';
import { LibraryViews } from './components/LibraryViews';
import { StorageView } from './components/StorageView';
import { QueuePanel } from './components/QueuePanel';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingOverlay } from './components/NowPlayingOverlay';
import { LyricsSyncModal } from './components/LyricsSyncModal';
import { OfflineReadyButton } from './components/OfflineReadyButton';

const AUDIO_ACCEPT = '.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm,audio/*';
const LYRIC_ACCEPT = '.ttml,.lrc,.srt,.txt,.xml';

const SESSION_STORAGE_KEY = 'echovault_session_v1';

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
  inspectorOpen: boolean;
  inspectorMode: 'queue' | 'lyrics';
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

  // Theme state (6 curated themes persisted locally)
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => getSavedTheme());

  useEffect(() => {
    applyThemeToDocument(activeTheme);
  }, [activeTheme]);

  // Vault state
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [lyricsMap, setLyricsMap] = useState<Record<string, LyricRecord>>({});
  const [playlists, setPlaylists] = useState<PlaylistRecord[]>([]);
  const [storageBreakdown, setStorageBreakdown] = useState<StorageBreakdown>({
    audioBytes: 0,
    artworkBytes: 0,
    lyricsBytes: 0,
    metadataBytes: 0,
    totalVaultBytes: 0,
    trackCount: 0,
    lyricCount: 0,
    playlistCount: 0,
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

  // AI Lyric Sync state
  const [aiSyncingTrackId, setAiSyncingTrackId] = useState<string | null>(null);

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
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(
    initialRouteResolution.route.playlistId
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('addedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const mainScrollRef = useRef<HTMLElement | null>(null);

  const navigateTo = useCallback(
    (next: AppRouteState, options?: { replace?: boolean }) => {
      setActiveSection(next.section);
      setSelectedAlbum(next.album);
      setSelectedArtist(next.artist);
      setSelectedPlaylistId(next.playlistId);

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
      setSelectedPlaylistId(route.playlistId);
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep document title in sync with current route
  useEffect(() => {
    const activePlaylist = selectedPlaylistId
      ? playlists.find((p) => p.id === selectedPlaylistId)
      : null;
    document.title = getDocumentTitleForRoute(
      {
        section: activeSection,
        album: selectedAlbum,
        artist: selectedArtist,
        playlistId: selectedPlaylistId,
      },
      activePlaylist?.name
    );
  }, [activeSection, selectedAlbum, selectedArtist, selectedPlaylistId, playlists]);

  // Right inspector (Lyrics / Queue split pane on landscape iPad)
  const [inspectorOpen, setInspectorOpen] = useState(initialSession?.inspectorOpen ?? true);
  const [inspectorMode, setInspectorMode] = useState<'queue' | 'lyrics'>(
    initialSession?.inspectorMode ?? 'lyrics'
  );

  // Now Playing & Sync Editor modals
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [syncEditorTrack, setSyncEditorTrack] = useState<TrackRecord | null>(null);

  // Playback engine state
  const [queue, setQueue] = useState<TrackRecord[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(
    typeof initialSession?.volume === 'number' ? initialSession.volume : 0.85
  );
  const [isMuted, setIsMuted] = useState(Boolean(initialSession?.isMuted));
  const [shuffle, setShuffle] = useState(Boolean(initialSession?.shuffle));
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(initialSession?.repeatMode ?? 'all');

  // Toast feedback & Drag overlay
  const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'error' } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  // Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const batchLyricInputRef = useRef<HTMLInputElement>(null);
  const singleLyricInputRef = useRef<HTMLInputElement>(null);
  const pendingLyricTrackRef = useRef<TrackRecord | null>(null);
  const shouldAutoPlayRef = useRef(Boolean(initialSession?.wasPlaying));
  const userPausedRef = useRef(!Boolean(initialSession?.wasPlaying));
  const isTrackSwitchingRef = useRef(false);
  const loadedTrackIdRef = useRef<string | null>(null);
  const pendingRestoreTimeRef = useRef<number | null>(null);
  const hasRestoredSessionRef = useRef(false);

  const currentTrack = currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;
  const currentLyric = currentTrack ? lyricsMap[currentTrack.id] ?? null : null;

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const refreshLibraryFromDb = useCallback(async () => {
    const [loadedTracks, loadedLyrics, loadedPlaylists, breakdown] = await Promise.all([
      getAllTracks(),
      getAllLyrics(),
      getAllPlaylists(),
      getStorageBreakdown(),
    ]);

    const sortedTracks = [...loadedTracks].sort((a, b) => b.addedAt - a.addedAt);
    const lMap: Record<string, LyricRecord> = {};
    for (const l of loadedLyrics) {
      lMap[l.trackId] = l;
    }

    setTracks(sortedTracks);
    setLyricsMap(lMap);
    setPlaylists(loadedPlaylists.sort((a, b) => b.updatedAt - a.updatedAt));
    setStorageBreakdown(breakdown);
    return sortedTracks;
  }, []);

  // Inspect offline readiness whenever tracks load or SW registers
  const refreshOfflineStatus = useCallback(
    async (trackList: TrackRecord[]) => {
      const snap = await inspectOfflineStatus(trackList);
      setOfflineStatus(snap);
    },
    []
  );

  useEffect(() => {
    refreshOfflineStatus(tracks);
  }, [tracks, refreshOfflineStatus]);

  useEffect(() => {
    const onSwUpdate = () => refreshOfflineStatus(tracks);
    window.addEventListener('echovault:sw-offline-ready', onSwUpdate);
    window.addEventListener('echovault:sw-registered', onSwUpdate);
    return () => {
      window.removeEventListener('echovault:sw-offline-ready', onSwUpdate);
      window.removeEventListener('echovault:sw-registered', onSwUpdate);
    };
  }, [tracks, refreshOfflineStatus]);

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
      const snapshot = await prepareAppForOffline(tracks, setOfflineProgress);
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
  }, [isCachingOffline, tracks, refreshLibraryFromDb, showToast]);

  // Initial load, demo seeding & session restoration
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await seedDemoLibrary(false);
        const loaded = await refreshLibraryFromDb();
        if (mounted && loaded.length > 0) {
          const saved = initialSession;
          const byId = new Map(loaded.map((t) => [t.id, t]));
          const restoredQueue =
            saved?.queueIds
              ?.map((id) => byId.get(id))
              .filter((t): t is TrackRecord => Boolean(t)) ?? [];

          const finalQueue = restoredQueue.length > 0 ? restoredQueue : loaded;
          const restoredIdx = saved?.currentTrackId
            ? finalQueue.findIndex((t) => t.id === saved.currentTrackId)
            : 0;
          const safeIdx = restoredIdx >= 0 ? restoredIdx : 0;

          if (saved && saved.currentTime > 0 && restoredIdx >= 0) {
            pendingRestoreTimeRef.current = saved.currentTime;
            setCurrentTime(saved.currentTime);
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
          inspectorOpen,
          inspectorMode,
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
      inspectorOpen,
      inspectorMode,
    ]
  );

  useEffect(() => {
    persistSessionSnapshot();
  }, [persistSessionSnapshot]);

  // Save exact second frequently while playing and immediately on refresh/hide
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (isPlaying) persistSessionSnapshot();
    }, 500);
    const onFlush = () => persistSessionSnapshot();
    window.addEventListener('beforeunload', onFlush);
    window.addEventListener('pagehide', onFlush);
    document.addEventListener('visibilitychange', onFlush);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('beforeunload', onFlush);
      window.removeEventListener('pagehide', onFlush);
      document.removeEventListener('visibilitychange', onFlush);
    };
  }, [isPlaying, persistSessionSnapshot]);

  // High-frequency requestAnimationFrame clock for smooth progress bar & word-by-word lyric animation
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused && Number.isFinite(audio.currentTime)) {
        setCurrentTime(audio.currentTime);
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
      const blob = await getAudioBlob(currentTrack.id);
      if (cancelled) return;

      if (!blob) {
        showToast(`Audio data missing for "${currentTrack.title}".`, 'error');
        setIsPlaying(false);
        return;
      }

      isTrackSwitchingRef.current = true;
      loadedTrackIdRef.current = currentTrack.id;

      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      activeObjectUrlRef.current = url;

      const restoreTarget = pendingRestoreTimeRef.current;
      pendingRestoreTimeRef.current = null;

      audio.src = url;
      audio.load();
      setCurrentTime(restoreTarget ?? 0);
      setDuration(currentTrack.duration || 0);

      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          artwork: currentTrack.artworkUrl
            ? [{ src: currentTrack.artworkUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      }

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

      if (restoreTarget !== null && restoreTarget > 0) {
        const clamped = Math.min(restoreTarget, Math.max(0, actualDur - 0.35));
        audio.currentTime = clamped;
        setCurrentTime(clamped);
      }

      isTrackSwitchingRef.current = false;

      if (shouldAutoPlayRef.current && !userPausedRef.current) {
        const startPlayback = async () => {
          try {
            await audio.play();
            setIsPlaying(true);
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
    };
  }, []);

  const handleTogglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!currentTrack && tracks.length > 0) {
      userPausedRef.current = false;
      shouldAutoPlayRef.current = true;
      setQueue(tracks);
      setCurrentIndex(0);
      return;
    }

    if (audio.paused) {
      try {
        userPausedRef.current = false;
        shouldAutoPlayRef.current = true;
        await audio.play();
        setIsPlaying(true);
        persistSessionSnapshot({ wasPlaying: true });
      } catch {
        showToast('Playback blocked by browser. Tap Play again.', 'error');
      }
    } else {
      userPausedRef.current = true;
      shouldAutoPlayRef.current = false;
      audio.pause();
      setIsPlaying(false);
      persistSessionSnapshot({ currentTime: audio.currentTime, wasPlaying: false });
    }
  }, [currentTrack, tracks, showToast, persistSessionSnapshot]);

  const handleNext = useCallback(() => {
    if (queue.length === 0) return;
    userPausedRef.current = false;
    shouldAutoPlayRef.current = true;

    if (queue.length === 1) {
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = 0;
        setCurrentTime(0);
        audio.play().then(() => setIsPlaying(true)).catch(() => {});
      }
      return;
    }

    if (shuffle) {
      let nextIdx = currentIndex;
      while (nextIdx === currentIndex) {
        nextIdx = Math.floor(Math.random() * queue.length);
      }
      setCurrentIndex(nextIdx);
      return;
    }

    if (currentIndex < queue.length - 1) {
      setCurrentIndex(currentIndex + 1);
    } else {
      setCurrentIndex(0);
    }
  }, [queue.length, shuffle, currentIndex]);

  const handlePrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      persistSessionSnapshot({ currentTime: 0 });
      return;
    }
    if (queue.length === 0) return;
    userPausedRef.current = false;
    shouldAutoPlayRef.current = true;
    if (queue.length === 1 && audio) {
      audio.currentTime = 0;
      setCurrentTime(0);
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
    (time: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const clamped = Math.max(0, Math.min(time, audio.duration || duration || time));
      audio.currentTime = clamped;
      setCurrentTime(clamped);
      persistSessionSnapshot({ currentTime: clamped });
    },
    [duration, persistSessionSnapshot]
  );

  const handleAudioEnded = useCallback(() => {
    const audio = audioRef.current;
    if (repeatMode === 'one' && audio) {
      userPausedRef.current = false;
      audio.currentTime = 0;
      setCurrentTime(0);
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
      return;
    }
    handleNext();
  }, [repeatMode, handleNext]);

  // Media Session Hardware/Lockscreen Controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.setActionHandler('play', handleTogglePlay);
    navigator.mediaSession.setActionHandler('pause', handleTogglePlay);
    navigator.mediaSession.setActionHandler('previoustrack', handlePrev);
    navigator.mediaSession.setActionHandler('nexttrack', handleNext);
  }, [handleTogglePlay, handlePrev, handleNext]);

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
        else handleSeek(currentTime + 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) handlePrev();
        else handleSeek(Math.max(0, currentTime - 5));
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
        setInspectorMode('lyrics');
        setInspectorOpen((v) => !v);
      } else if (e.code === 'KeyF' && currentTrack) {
        setNowPlayingOpen((v) => !v);
      } else if (e.code === 'Escape') {
        setNowPlayingOpen(false);
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleNext, handlePrev, handleSeek, currentTime, currentTrack, syncEditorTrack]);

  // --- AI Auto-Sync Lyrics Handler ---
  const handleAiAutoSync = useCallback(
    async (track: TrackRecord, rawLyricsText?: string) => {
      if (aiSyncingTrackId) {
        showToast('AI lyric sync is already running for another track.');
        return;
      }
      if (!navigator.onLine) {
        showToast(
          'AI auto-sync needs an internet connection once — synced lyrics are saved permanently offline.',
          'error'
        );
        return;
      }

      setAiSyncingTrackId(track.id);
      showToast(`AI is listening & syncing lyrics for "${track.title}"...`);

      try {
        const blob = await getAudioBlob(track.id);
        if (!blob) {
          throw new Error(`Audio file not found in offline vault for "${track.title}".`);
        }

        const prepared = await prepareAudioForAiSync(blob, track.mimeType || 'audio/mpeg');
        const existingLyrics =
          typeof rawLyricsText === 'string' && rawLyricsText.trim().length > 0
            ? rawLyricsText.trim()
            : lyricsMap[track.id]?.lines.map((l) => l.text).join('\n') || '';

        const response = await fetch('/api/sync-lyrics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: prepared.base64,
            mimeType: prepared.mimeType,
            lyricsText: existingLyrics,
            duration: track.duration,
            title: track.title,
            artist: track.artist,
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          lines?: LyricLine[];
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error || `AI sync request failed (${response.status}).`);
        }

        if (!data.lines || !Array.isArray(data.lines) || data.lines.length === 0) {
          throw new Error('AI could not align any lyric lines for this audio.');
        }

        const serializedText = existingLyrics || data.lines.map((l) => l.text).join('\n');
        const syncedRecord: LyricRecord = {
          trackId: track.id,
          format: 'synced',
          syncMode: 'word',
          lines: data.lines,
          fileName: `${track.title.replace(/[^\w\s-]/g, '').trim() || 'lyrics'}.lrc`,
          rawSize: new Blob([serializedText]).size,
          offsetMs: 0,
          metadata: { title: track.title, artist: track.artist, album: track.album },
          updatedAt: Date.now(),
        };

        await saveLyric(syncedRecord);
        await refreshLibraryFromDb();
        showToast(`AI word-synced lyrics for "${track.title}" & saved offline.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI lyric sync failed.';
        showToast(msg, 'error');
      } finally {
        setAiSyncingTrackId(null);
      }
    },
    [aiSyncingTrackId, lyricsMap, refreshLibraryFromDb, showToast]
  );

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
          `Saved ${importedCount} ${importedCount === 1 ? 'track' : 'tracks'} to your offline vault.`
        );
      } else {
        showToast('No supported audio files found (MP3, WAV, M4A, OGG, FLAC).', 'error');
      }
    },
    [refreshLibraryFromDb, currentTrack, showToast]
  );

  const handleImportSingleLyricFile = useCallback(
    async (file: File, trackId: string) => {
      const targetTrack = tracks.find((t) => t.id === trackId);
      if (!targetTrack) return;

      try {
        const rawText = await file.text();
        const parsed = parseLyricsFile(rawText, file.name, targetTrack.id, targetTrack.duration);
        await saveLyric(parsed);
        await refreshLibraryFromDb();

        // Automatically AI-sync plain unsynced lyrics when uploaded online!
        if (parsed.syncMode === 'plain' && navigator.onLine) {
          showToast(`Uploaded lyrics for "${targetTrack.title}" — starting AI auto-sync...`);
          void handleAiAutoSync(targetTrack, rawText);
        } else {
          showToast(`Attached ${parsed.format.toUpperCase()} lyrics to "${targetTrack.title}".`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to parse lyric file.';
        showToast(msg, 'error');
      }
    },
    [tracks, refreshLibraryFromDb, showToast, handleAiAutoSync]
  );

  const handleBatchImportLyricFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      let matchedCount = 0;
      const plainToAutoSync: Array<{ track: TrackRecord; rawText: string }> = [];

      for (const file of fileArray) {
        if (!/\.(ttml|lrc|srt|txt|xml)$/i.test(file.name)) continue;
        try {
          const rawText = await file.text();
          const probe = parseLyricsFile(rawText, file.name, '__probe__', 180);
          const matchedTrack = matchLyricToTrack(file.name, probe.metadata, tracks);
          if (matchedTrack) {
            const finalRec = parseLyricsFile(
              rawText,
              file.name,
              matchedTrack.id,
              matchedTrack.duration
            );
            await saveLyric(finalRec);
            matchedCount++;
            if (finalRec.syncMode === 'plain') {
              plainToAutoSync.push({ track: matchedTrack, rawText });
            }
          }
        } catch (err) {
          console.error('Batch lyric parse error:', err);
        }
      }

      if (matchedCount > 0) {
        await refreshLibraryFromDb();
        if (plainToAutoSync.length > 0 && navigator.onLine) {
          showToast(
            `Matched ${matchedCount} lyric ${matchedCount === 1 ? 'file' : 'files'} — AI auto-syncing plain lyrics...`
          );
          void handleAiAutoSync(plainToAutoSync[0].track, plainToAutoSync[0].rawText);
        } else {
          showToast(
            `Matched and stored lyrics for ${matchedCount} ${matchedCount === 1 ? 'track' : 'tracks'}.`
          );
        }
      } else {
        showToast(
          'No matching tracks found by ID or metadata. Attach lyrics directly from a track menu.',
          'error'
        );
      }
    },
    [tracks, refreshLibraryFromDb, showToast, handleAiAutoSync]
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

  const handleSaveManualLyrics = useCallback(
    async (lyric: LyricRecord) => {
      await saveLyric(lyric);
      await refreshLibraryFromDb();
      showToast('Synchronized lyrics saved offline.');
    },
    [refreshLibraryFromDb, showToast]
  );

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

  const handleDeleteTrack = useCallback(
    async (trackId: string) => {
      await deleteTrack(trackId);
      setQueue((prev) => {
        const filtered = prev.filter((t) => t.id !== trackId);
        if (currentTrack?.id === trackId) {
          loadedTrackIdRef.current = null;
          if (filtered.length === 0) {
            userPausedRef.current = true;
            shouldAutoPlayRef.current = false;
            if (audioRef.current) audioRef.current.pause();
            setIsPlaying(false);
            setCurrentIndex(-1);
          } else {
            setCurrentIndex(0);
          }
        } else if (currentTrack) {
          const newIdx = filtered.findIndex((t) => t.id === currentTrack.id);
          setCurrentIndex(newIdx);
        }
        return filtered;
      });
      await refreshLibraryFromDb();
      showToast('Track removed from offline storage.');
    },
    [currentTrack, refreshLibraryFromDb, showToast]
  );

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
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Downloading "${fileName}"...`);
      } catch (err) {
        console.error('Track download error:', err);
        showToast('Could not download audio file.', 'error');
      }
    },
    [showToast]
  );

  const handleCreatePlaylist = useCallback(
    async (name: string) => {
      const pl: PlaylistRecord = {
        id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        trackIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await savePlaylist(pl);
      await refreshLibraryFromDb();
      navigateTo({ section: 'playlists', album: null, artist: null, playlistId: pl.id });
      showToast(`Created playlist "${name}".`);
    },
    [navigateTo, refreshLibraryFromDb, showToast]
  );

  const handleDeletePlaylist = useCallback(
    async (playlistId: string) => {
      await deletePlaylist(playlistId);
      await refreshLibraryFromDb();
      if (selectedPlaylistId === playlistId) {
        navigateTo({ section: 'playlists', album: null, artist: null, playlistId: null }, { replace: true });
      }
      showToast('Playlist deleted.');
    },
    [navigateTo, refreshLibraryFromDb, selectedPlaylistId, showToast]
  );

  const handleAddTrackToPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      if (pl.trackIds.includes(trackId)) {
        showToast(`Already in "${pl.name}".`);
        return;
      }
      await savePlaylist({
        ...pl,
        trackIds: [...pl.trackIds, trackId],
        updatedAt: Date.now(),
      });
      await refreshLibraryFromDb();
      showToast(`Added to "${pl.name}".`);
    },
    [playlists, refreshLibraryFromDb, showToast]
  );

  const handleRemoveTrackFromPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      await savePlaylist({
        ...pl,
        trackIds: pl.trackIds.filter((id) => id !== trackId),
        updatedAt: Date.now(),
      });
      await refreshLibraryFromDb();
    },
    [playlists, refreshLibraryFromDb]
  );

  const handleRestoreDemo = useCallback(async () => {
    await seedDemoLibrary(true);
    const loaded = await refreshLibraryFromDb();
    if (queue.length === 0 && loaded.length > 0) {
      setQueue(loaded);
      setCurrentIndex(0);
    }
    showToast('Demo sample audio and synchronized lyrics restored.');
  }, [refreshLibraryFromDb, queue.length, showToast]);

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

  // Drag & Drop mixed audio + lyric files anywhere in window
  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const audioFiles = files.filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(f.name)
    );
    const lyricFiles = files.filter((f) => /\.(ttml|lrc|srt|txt|xml)$/i.test(f.name));

    if (audioFiles.length > 0) await handleImportAudioFiles(audioFiles);
    if (lyricFiles.length > 0) await handleBatchImportLyricFiles(lyricFiles);
  };

  const favoriteCount = useMemo(() => tracks.filter((t) => t.isFavorite).length, [tracks]);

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
        accept={LYRIC_ACCEPT}
        onChange={(e) => {
          if (e.target.files) handleBatchImportLyricFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Import lyric files"
      />
      <input
        ref={singleLyricInputRef}
        type="file"
        accept={LYRIC_ACCEPT}
        onChange={(e) => {
          const f = e.target.files?.[0];
          const target = pendingLyricTrackRef.current;
          if (f && target) handleImportSingleLyricFile(f, target.id);
          pendingLyricTrackRef.current = null;
          e.target.value = '';
        }}
        className="hidden"
        aria-label="Attach lyric file to song"
      />

      {/* Hidden HTML5 Audio Engine */}
      <audio
        ref={audioRef}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={handleAudioEnded}
        onPlay={() => {
          setIsPlaying(true);
          persistSessionSnapshot({ wasPlaying: true });
        }}
        onPause={(e) => {
          const audioEl = e.currentTarget;
          if (!userPausedRef.current && !audioEl.ended && !isTrackSwitchingRef.current && audioEl.src) {
            window.setTimeout(() => {
              if (!userPausedRef.current && audioEl.paused && !audioEl.ended && !isTrackSwitchingRef.current) {
                audioEl.play().catch(() => {
                  setIsPlaying(false);
                });
              }
            }, 120);
            return;
          }
          setIsPlaying(false);
          persistSessionSnapshot();
        }}
      />

      {/* Main iPad Split-View Shell */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          activeSection={activeSection}
          selectedPlaylistId={selectedPlaylistId}
          playlists={playlists}
          trackCount={tracks.length}
          favoriteCount={favoriteCount}
          totalVaultBytes={storageBreakdown.totalVaultBytes}
          activeTheme={activeTheme}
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
          onSelectPlaylist={(plId) => {
            navigateTo({ section: 'playlists', album: null, artist: null, playlistId: plId });
          }}
          onCreatePlaylist={handleCreatePlaylist}
          onTriggerImportAudio={() => audioInputRef.current?.click()}
        />

        {/* Center Library Workspace */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-ev-bg">
          {/* Compact Top Search & Action Toolbar */}
          <header className="pt-safe flex shrink-0 items-center justify-between gap-3 border-b border-ev-border bg-ev-bg/90 px-4 py-3 backdrop-blur-md sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover lg:hidden"
                aria-label="Open navigation sidebar"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="relative flex-1 max-w-md">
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

            <div className="flex shrink-0 items-center gap-2">
              {!isOnline && (
                <div className="hidden items-center gap-1.5 text-xs font-medium text-ev-accent md:flex">
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>Offline</span>
                </div>
              )}

              {/* One-tap Load Offline / Offline Ready Button */}
              <OfflineReadyButton
                status={offlineStatus}
                isCaching={isCachingOffline}
                progress={offlineProgress}
                isOnline={isOnline}
                onLoadOffline={handleLoadOffline}
                variant="toolbar"
              />

              <button
                type="button"
                onClick={() => batchLyricInputRef.current?.click()}
                className="hidden min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover md:flex whitespace-nowrap shrink-0"
                title="Import .ttml, .lrc, .srt, or .txt lyric files (plain text auto-syncs with AI)"
              >
                <FileText className="h-4 w-4 text-ev-accent" />
                <span>Import Lyrics</span>
              </button>

              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover lg:hidden whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4 text-ev-accent" />
                <span>Import</span>
              </button>
            </div>
          </header>

          {/* Scrollable Main Content Area */}
          <main ref={mainScrollRef} className="ev-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-7">
            <div className="mx-auto max-w-5xl pb-8">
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
                        tracks={tracks}
                        lyricsMap={lyricsMap}
                        isOnline={isOnline}
                        offlineStatus={offlineStatus}
                        isCachingOffline={isCachingOffline}
                        offlineProgress={offlineProgress}
                        onLoadOffline={handleLoadOffline}
                        onDownloadTrack={handleDownloadTrack}
                        onDeleteTrack={handleDeleteTrack}
                        onRestoreDemo={handleRestoreDemo}
                        onClearAll={handleClearAllVault}
                        onRequestPersistence={handleRequestPersistence}
                        onTriggerImportAudio={() => audioInputRef.current?.click()}
                        onTriggerBatchImportLyrics={() => batchLyricInputRef.current?.click()}
                      />
                    ) : (
                      <LibraryViews
                        section={activeSection}
                        tracks={tracks}
                        lyricsMap={lyricsMap}
                        playlists={playlists}
                        selectedAlbum={selectedAlbum}
                        selectedArtist={selectedArtist}
                        selectedPlaylistId={selectedPlaylistId}
                        searchQuery={searchQuery}
                        sortKey={sortKey}
                        sortDir={sortDir}
                        currentTrackId={currentTrack?.id ?? null}
                        isPlaying={isPlaying}
                        onChangeSort={(key) => {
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
                        onOpenSyncEditorForTrack={(track) => {
                          if (currentTrack?.id !== track.id) {
                            handlePlayTrack(track, tracks);
                          }
                          setSyncEditorTrack(track);
                        }}
                        onAiAutoSyncTrack={(track) => {
                          void handleAiAutoSync(track);
                        }}
                        onSelectAlbum={(albumName) =>
                          navigateTo({
                            section: 'albums',
                            album: albumName,
                            artist: null,
                            playlistId: null,
                          })
                        }
                        onSelectArtist={(artistName) =>
                          navigateTo({
                            section: 'artists',
                            album: null,
                            artist: artistName,
                            playlistId: null,
                          })
                        }
                        onSelectPlaylist={(id) =>
                          navigateTo({
                            section: 'playlists',
                            album: null,
                            artist: null,
                            playlistId: id,
                          })
                        }
                        onCreatePlaylist={handleCreatePlaylist}
                        onDeletePlaylist={handleDeletePlaylist}
                        onAddTrackToPlaylist={handleAddTrackToPlaylist}
                        onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
                        onTriggerImportAudio={() => audioInputRef.current?.click()}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              )}
            </div>
          </main>
        </div>

        {/* Right Split-View Inspector (Live Lyrics / Queue) on Wide Tablet & Desktop */}
        <AnimatePresence initial={false}>
          {inspectorOpen && (
            <motion.div
              key="right-inspector"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 360, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className="hidden xl:flex h-full overflow-hidden shrink-0"
            >
              <QueuePanel
              mode={inspectorMode}
              onChangeMode={setInspectorMode}
              queue={queue}
              currentIndex={currentIndex}
              currentTrack={currentTrack}
              currentLyric={currentLyric}
              currentTime={currentTime}
              isAiSyncing={Boolean(currentTrack && aiSyncingTrackId === currentTrack.id)}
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
              onUpdateOffset={handleUpdateLyricOffset}
              onRemoveLyrics={handleRemoveLyrics}
              onOpenSyncEditor={() => {
                if (currentTrack) setSyncEditorTrack(currentTrack);
              }}
              onAiAutoSync={(track, rawText) => {
                void handleAiAutoSync(track, rawText);
              }}
              onClose={() => setInspectorOpen(false)}
            />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Persistent Dock Mini-Player */}
      <MiniPlayer
        track={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        inspectorOpen={inspectorOpen}
        inspectorMode={inspectorMode}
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
        onOpenNowPlaying={() => setNowPlayingOpen(true)}
        onToggleInspector={(mode) => {
          if (window.innerWidth < 1280) {
            setNowPlayingOpen(true);
            return;
          }
          if (inspectorOpen && inspectorMode === mode) {
            setInspectorOpen(false);
          } else {
            setInspectorMode(mode);
            setInspectorOpen(true);
          }
        }}
      />

      {/* Full-Screen Animated Now Playing Overlay */}
      <NowPlayingOverlay
        isOpen={nowPlayingOpen}
        track={currentTrack}
        lyric={currentLyric}
        queue={queue}
        currentIndex={currentIndex}
        isPlaying={isPlaying}
        isAiSyncing={Boolean(currentTrack && aiSyncingTrackId === currentTrack.id)}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        isMuted={isMuted}
        shuffle={shuffle}
        repeatMode={repeatMode}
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
        onUpdateOffset={handleUpdateLyricOffset}
        onRemoveLyrics={handleRemoveLyrics}
        onOpenSyncEditor={() => {
          if (currentTrack) setSyncEditorTrack(currentTrack);
        }}
        onAiAutoSync={(track, rawText) => {
          void handleAiAutoSync(track, rawText);
        }}
      />

      {/* Manual Sync Lyrics Editor Studio */}
      <AnimatePresence>
        {syncEditorTrack && (
          <LyricsSyncModal
            key={syncEditorTrack.id}
            isOpen={true}
            track={syncEditorTrack}
            existingLyric={lyricsMap[syncEditorTrack.id] ?? null}
            currentTime={currentTrack?.id === syncEditorTrack.id ? currentTime : 0}
            isPlaying={currentTrack?.id === syncEditorTrack.id && isPlaying}
            isAiSyncing={aiSyncingTrackId === syncEditorTrack.id}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onSaveLyrics={handleSaveManualLyrics}
            onAiAutoSync={handleAiAutoSync}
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
                Drop Audio or Lyric Files to Store Offline
              </h3>
              <p className="mt-1.5 text-sm text-ev-muted">
                Supports MP3, WAV, M4A, OGG, FLAC and .ttml, .lrc, .srt, .txt lyrics (plain text auto-syncs with AI)
              </p>
            </motion.div>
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
            className={`fixed bottom-24 right-5 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-red-400/35 bg-red-950/95 text-red-100'
                : 'border-ev-border bg-ev-elevated/95 text-ev-text'
            }`}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
