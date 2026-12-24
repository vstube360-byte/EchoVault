import React, { useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  Check,
  FileText,
  FileUp,
  FolderArchive,
  Globe,
  HardDrive,
  ListX,
  Loader2,
  Palette,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Waves,
  WifiOff,
  X,
} from 'lucide-react';
import { LyricsSourceId, TrackRecord } from '../types/music';
import { LYRICS_SOURCES } from '../utils/onlineLyrics';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { useLyricsQueueStore, useWaveQueueStore } from '../utils/backgroundStore';
import { DynamicArtworkPalette, ECHOVAULT_THEMES, ThemeId } from '../utils/themes';
import { OfflineReadyButton } from './OfflineReadyButton';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  // Online lyrics source preferences
  defaultLyricsSource: LyricsSourceId;
  onSelectDefaultLyricsSource: (sourceId: LyricsSourceId) => void;
  lyricsAutoFallback: boolean;
  onToggleLyricsAutoFallback: (enabled: boolean) => void;
  preferWordLyrics: boolean;
  onTogglePreferWordLyrics: (enabled: boolean) => void;
  // Library actions moved from top bar
  onTriggerImportAudio: () => void;
  onTriggerImportLyrics: () => void;
  onTriggerImportLiked: () => void;
  zipBusyLabel?: string | null;
  onExportAllZip: () => void;
  onTriggerImportZip: () => void;
  onOpenNotAvailableSongs: () => void;
  spotifyTotalCount: number;
  missingSpotifyCount: number;
  showNotAvailableOnly: boolean;
  // Background sync queues moved from top bar
  tracks: TrackRecord[];
  hasLyricsMap: Record<string, boolean>;
  isOnline: boolean;
  onToggleLyricsQueuePause: () => void;
  onRetryMissingLyrics: () => void;
  onDeleteAllLyrics: () => void;
  onToggleWaveQueuePause: () => void;
  onRetryMissingWaves: () => void;
  // Offline & storage
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  onLoadOffline: () => void;
  onOpenOfflineStorage: () => void;
  // Theme & Visual Layout
  activeTheme: ThemeId;
  dynamicPalette?: DynamicArtworkPalette | null;
  onSelectTheme: (theme: ThemeId) => void;
  combineCircleAndLyrics: boolean;
  onToggleCombineCircleAndLyrics: () => void;
  showLyricsInMediaPlayer: boolean;
  onToggleShowLyricsInMediaPlayer: (enabled: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  defaultLyricsSource,
  onSelectDefaultLyricsSource,
  lyricsAutoFallback,
  onToggleLyricsAutoFallback,
  preferWordLyrics,
  onTogglePreferWordLyrics,
  onTriggerImportAudio,
  onTriggerImportLyrics,
  onTriggerImportLiked,
  zipBusyLabel = null,
  onExportAllZip,
  onTriggerImportZip,
  onOpenNotAvailableSongs,
  spotifyTotalCount,
  missingSpotifyCount,
  showNotAvailableOnly,
  tracks,
  hasLyricsMap,
  isOnline,
  onToggleLyricsQueuePause,
  onRetryMissingLyrics,
  onDeleteAllLyrics,
  onToggleWaveQueuePause,
  onRetryMissingWaves,
  offlineStatus,
  isCachingOffline,
  offlineProgress,
  onLoadOffline,
  onOpenOfflineStorage,
  activeTheme,
  dynamicPalette = null,
  onSelectTheme,
  combineCircleAndLyrics,
  onToggleCombineCircleAndLyrics,
  showLyricsInMediaPlayer,
  onToggleShowLyricsInMediaPlayer,
}) => {
  const lyricsQueue = useLyricsQueueStore();
  const waveQueue = useWaveQueueStore();
  const [confirmDeleteAllLyrics, setConfirmDeleteAllLyrics] = React.useState(false);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteAllLyrics(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const libraryTracks = useMemo(() => tracks.filter((t) => !t.isSample), [tracks]);

  const lyricsSummary = useMemo(() => {
    let savedCount = 0;
    let notFoundCount = 0;
    let remainingCount = 0;
    for (const track of libraryTracks) {
      if (hasLyricsMap[track.id]) savedCount++;
      else if (lyricsQueue.statusMap[track.id] === 'not_found') notFoundCount++;
      else remainingCount++;
    }
    const totalCount = libraryTracks.length;
    const processedCount = savedCount + notFoundCount;
    const progressPct = totalCount > 0 ? Math.round((processedCount / totalCount) * 100) : 0;
    const activeTrack = lyricsQueue.activeTrackId
      ? libraryTracks.find((t) => t.id === lyricsQueue.activeTrackId) ?? null
      : null;
    return {
      totalCount,
      savedCount,
      notFoundCount,
      remainingCount,
      progressPct,
      activeTrack,
    };
  }, [libraryTracks, hasLyricsMap, lyricsQueue.statusMap, lyricsQueue.activeTrackId]);

  const waveSummary = useMemo(() => {
    let readyCount = 0;
    let failedCount = 0;
    let remainingCount = 0;
    for (const track of libraryTracks) {
      if (waveQueue.readyIds[track.id]) readyCount++;
      else if (waveQueue.statusMap[track.id] === 'failed') failedCount++;
      else remainingCount++;
    }
    const totalCount = libraryTracks.length;
    const processedCount = readyCount + failedCount;
    const progressPct = totalCount > 0 ? Math.round((processedCount / totalCount) * 100) : 0;
    const activeTrack = waveQueue.activeTrackId
      ? libraryTracks.find((t) => t.id === waveQueue.activeTrackId) ?? null
      : null;
    return {
      totalCount,
      readyCount,
      failedCount,
      remainingCount,
      progressPct,
      activeTrack,
    };
  }, [libraryTracks, waveQueue.readyIds, waveQueue.statusMap, waveQueue.activeTrackId]);

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-md sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 18, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 420, damping: 36 }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-ev-border bg-ev-surface text-ev-text shadow-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-ev-border px-6 py-4">
          <div>
            <h2
              id="settings-modal-title"
              className="font-display text-lg font-semibold tracking-tight text-ev-text"
            >
              Settings
            </h2>
            <p className="mt-0.5 text-xs text-ev-muted">
              Lyrics sources, library imports, background queues, and offline storage
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="ev-scroll flex-1 overflow-y-auto px-6 py-6 space-y-8">
          {/* 1. Online Lyrics Sources */}
          <section aria-labelledby="settings-lyrics-heading">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="settings-lyrics-heading"
                  className="font-display text-base font-semibold text-ev-text"
                >
                  Online Lyrics Sources
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ev-muted">
                  Choose which catalog EchoVault tries first. When you switch sources on a track and it finds lyrics, that source automatically becomes your new default.
                </p>
              </div>
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-ev-accent" aria-hidden="true" />
            </div>

            <div
              className="mt-4 divide-y divide-ev-border overflow-hidden rounded-xl border border-ev-border bg-ev-bg/60"
              role="radiogroup"
              aria-label="Default online lyrics source"
            >
              {LYRICS_SOURCES.map((src) => {
                const isDefault = src.id === defaultLyricsSource;
                return (
                  <button
                    key={src.id}
                    type="button"
                    role="radio"
                    aria-checked={isDefault}
                    onClick={() => onSelectDefaultLyricsSource(src.id)}
                    className={`flex min-h-[54px] w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors ${
                      isDefault ? 'bg-ev-accent/10' : 'hover:bg-ev-hover'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                        <span>{src.label}</span>
                        <span aria-hidden="true" className="text-ev-muted/60">
                          ·
                        </span>
                        <span className="text-xs font-normal text-ev-muted">
                          {src.supportsSync ? 'Synced & plain' : 'Plain text'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-ev-muted">{src.description}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {isDefault && (
                        <span className="text-xs font-medium text-ev-accent">Default</span>
                      )}
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                          isDefault
                            ? 'border-ev-accent bg-ev-accent text-ev-on-accent'
                            : 'border-ev-border bg-transparent'
                        }`}
                      >
                        {isDefault && <Check className="h-3 w-3" strokeWidth={3} />}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Auto-fallback toggle */}
            <div className="mt-3 flex items-center justify-between gap-4 rounded-xl border border-ev-border bg-ev-bg/40 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ev-text">
                  Auto-try other sources if default has no match
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Automatically falls back through remaining sources and saves whichever source succeeds as default.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={lyricsAutoFallback}
                onClick={() => onToggleLyricsAutoFallback(!lyricsAutoFallback)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  lyricsAutoFallback ? 'bg-ev-accent' : 'border border-ev-border bg-ev-hover'
                }`}
              >
                <span className="sr-only">Toggle automatic lyrics source fallback</span>
                <span
                  className={`inline-block h-5 w-5 transform rounded-full shadow transition-transform ${
                    lyricsAutoFallback
                      ? 'translate-x-6 bg-ev-on-accent'
                      : 'translate-x-1 bg-ev-muted'
                  }`}
                />
              </button>
            </div>

            {/* Prefer word-by-word lyrics toggle */}
            <div className="mt-3 flex items-center justify-between gap-4 rounded-xl border border-ev-border bg-ev-bg/40 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ev-text">
                  Prefer word-by-word synced lyrics
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Prioritizes per-word karaoke timestamps (NetEase YRC &amp; Enhanced LRC) over standard line-synced lyrics.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferWordLyrics}
                onClick={() => onTogglePreferWordLyrics(!preferWordLyrics)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  preferWordLyrics ? 'bg-ev-accent' : 'border border-ev-border bg-ev-hover'
                }`}
              >
                <span className="sr-only">Toggle word-by-word lyrics preference</span>
                <span
                  className={`inline-block h-5 w-5 transform rounded-full shadow transition-transform ${
                    preferWordLyrics
                      ? 'translate-x-6 bg-ev-on-accent'
                      : 'translate-x-1 bg-ev-muted'
                  }`}
                />
              </button>
            </div>

            {/* Delete all lyrics across all songs */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/20 bg-red-500/[0.05] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ev-text">
                  Delete all stored lyrics
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Remove saved lyrics from all songs ({Object.keys(hasLyricsMap).length} stored). Useful before re-syncing from a new source or clearing text.
                </p>
              </div>
              {!confirmDeleteAllLyrics ? (
                <button
                  type="button"
                  disabled={Object.keys(hasLyricsMap).length === 0}
                  onClick={() => setConfirmDeleteAllLyrics(true)}
                  className="flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-1.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete All Lyrics</span>
                </button>
              ) : (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteAllLyrics();
                      setConfirmDeleteAllLyrics(false);
                    }}
                    className="min-h-[38px] cursor-pointer rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-600"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAllLyrics(false)}
                    className="min-h-[38px] cursor-pointer rounded-lg border border-ev-border px-3 py-1.5 text-xs text-ev-muted hover:text-ev-text"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </section>

          <hr className="border-ev-border" />

          {/* 2. Library & Imports (moved from top bar) */}
          <section aria-labelledby="settings-imports-heading">
            <h3
              id="settings-imports-heading"
              className="font-display text-base font-semibold text-ev-text"
            >
              Library &amp; Imports
            </h3>
            <p className="mt-1 text-xs text-ev-muted">
              Add local audio, batch lyric files, or compare against your exported liked songs list.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTriggerImportAudio();
                }}
                className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover"
              >
                <Upload className="h-4 w-4 shrink-0 text-ev-accent" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">Import Music</div>
                  <div className="text-xs text-ev-muted truncate">MP3, WAV, M4A, OGG, FLAC</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTriggerImportLyrics();
                }}
                className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover"
              >
                <FileText className="h-4 w-4 shrink-0 text-ev-accent" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">Import Lyrics</div>
                  <div className="text-xs text-ev-muted truncate">Batch .lrc, .ttml, .srt, .txt</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTriggerImportLiked();
                }}
                className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover"
              >
                <FileUp className="h-4 w-4 shrink-0 text-ev-accent" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">Import Liked List</div>
                  <div className="text-xs text-ev-muted truncate">CSV, JSON, or TXT export</div>
                </div>
              </button>

              <button
                type="button"
                onClick={onExportAllZip}
                disabled={Boolean(zipBusyLabel) || libraryTracks.length === 0}
                className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {zipBusyLabel ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />
                ) : (
                  <Archive className="h-4 w-4 shrink-0 text-ev-accent" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">
                    {zipBusyLabel ? 'Working on ZIP...' : 'Download All (.zip)'}
                  </div>
                  <div className="text-xs text-ev-muted truncate">
                    {zipBusyLabel || 'Export all songs & synced lyrics'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={Boolean(zipBusyLabel)}
                onClick={() => {
                  onClose();
                  onTriggerImportZip();
                }}
                className="flex min-h-[52px] items-center gap-3 rounded-xl border border-ev-border bg-ev-elevated px-4 py-3 text-left transition-colors hover:bg-ev-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderArchive className="h-4 w-4 shrink-0 text-ev-accent" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">Import Backup (.zip)</div>
                  <div className="text-xs text-ev-muted truncate">Restore songs &amp; lyrics archive</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenNotAvailableSongs();
                }}
                className={`flex min-h-[52px] items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors sm:col-span-2 ${
                  showNotAvailableOnly
                    ? 'border-ev-accent/45 bg-ev-accent/10 hover:bg-ev-accent/15'
                    : 'border-ev-border bg-ev-elevated hover:bg-ev-hover'
                }`}
              >
                <ListX className="h-4 w-4 shrink-0 text-ev-accent" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ev-text">Not Available Songs</div>
                  <div className="text-xs text-ev-muted tabular-nums truncate">
                    {spotifyTotalCount > 0
                      ? `${missingSpotifyCount} of ${spotifyTotalCount} missing locally`
                      : 'Compare liked songs with vault'}
                  </div>
                </div>
              </button>
            </div>
          </section>

          <hr className="border-ev-border" />

          {/* 3. Background Queues (moved from top bar) */}
          <section aria-labelledby="settings-queues-heading" className="space-y-4">
            <div>
              <h3
                id="settings-queues-heading"
                className="font-display text-base font-semibold text-ev-text"
              >
                Background Queues
              </h3>
              <p className="mt-1 text-xs text-ev-muted">
                Manage automatic offline lyrics syncing and 60 FPS visualizer beat preloading.
              </p>
            </div>

            {libraryTracks.length === 0 ? (
              <p className="text-xs text-ev-muted">
                Import songs to start automatic lyrics syncing and wave preloading.
              </p>
            ) : (
              <div className="space-y-4">
                {/* Lyrics Sync Queue */}
                <div className="rounded-xl border border-ev-border bg-ev-bg/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                        {!isOnline ? (
                          <WifiOff className="h-4 w-4 text-ev-muted" />
                        ) : lyricsQueue.isSyncing && !lyricsQueue.isPaused ? (
                          <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                        ) : (
                          <Globe className="h-4 w-4 text-ev-accent" />
                        )}
                        <span>Lyrics Auto-Sync</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ev-muted tabular-nums">
                        <span>{lyricsSummary.savedCount} saved</span>
                        <span aria-hidden="true">·</span>
                        <span>{lyricsSummary.remainingCount} remaining</span>
                        <span aria-hidden="true">·</span>
                        <span>{lyricsSummary.notFoundCount} not found</span>
                      </div>
                    </div>
                    <span className="font-mono-tabular text-xs font-medium text-ev-text">
                      {lyricsSummary.savedCount}/{lyricsSummary.totalCount}
                    </span>
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
                    <div
                      className="h-full rounded-full bg-ev-accent transition-all duration-300"
                      style={{ width: `${lyricsSummary.progressPct}%` }}
                    />
                  </div>

                  {lyricsSummary.activeTrack && (
                    <p className="mt-2 truncate text-xs text-ev-muted">
                      Syncing: <span className="text-ev-text">{lyricsSummary.activeTrack.title}</span>
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onToggleLyricsQueuePause}
                      disabled={!isOnline && !lyricsQueue.isPaused}
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                    >
                      {lyricsQueue.isPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Resume Sync</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Pause Sync</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onRetryMissingLyrics}
                      disabled={
                        !isOnline ||
                        (lyricsSummary.notFoundCount === 0 && lyricsSummary.remainingCount === 0)
                      }
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-ev-accent" />
                      <span>Retry Missing</span>
                    </button>
                  </div>
                </div>

                {/* 60 FPS Wave Preload Queue */}
                <div className="rounded-xl border border-ev-border bg-ev-bg/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                        {waveQueue.isPreloading && !waveQueue.isPaused ? (
                          <Loader2 className="h-4 w-4 animate-spin text-ev-accent" />
                        ) : (
                          <Waves className="h-4 w-4 text-ev-accent" />
                        )}
                        <span>60 FPS Wave Preload</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ev-muted tabular-nums">
                        <span>{waveSummary.readyCount} ready</span>
                        <span aria-hidden="true">·</span>
                        <span>{waveSummary.remainingCount} queued</span>
                        {waveSummary.failedCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{waveSummary.failedCount} failed</span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="font-mono-tabular text-xs font-medium text-ev-text">
                      {waveSummary.readyCount}/{waveSummary.totalCount}
                    </span>
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
                    <div
                      className="h-full rounded-full bg-ev-accent transition-all duration-300"
                      style={{ width: `${waveSummary.progressPct}%` }}
                    />
                  </div>

                  {waveSummary.activeTrack && (
                    <p className="mt-2 truncate text-xs text-ev-muted">
                      Preloading: <span className="text-ev-text">{waveSummary.activeTrack.title}</span>
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onToggleWaveQueuePause}
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
                    >
                      {waveQueue.isPaused ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Resume Preload</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-ev-accent" />
                          <span>Pause Preload</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onRetryMissingWaves}
                      disabled={waveSummary.failedCount === 0 && waveSummary.remainingCount === 0}
                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-45 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-ev-accent" />
                      <span>Retry Missing</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          <hr className="border-ev-border" />

          {/* 4. Offline Mode & Storage */}
          <section aria-labelledby="settings-offline-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3
                id="settings-offline-heading"
                className="font-display text-base font-semibold text-ev-text"
              >
                Offline Mode &amp; Storage
              </h3>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenOfflineStorage();
                }}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ev-accent hover:bg-ev-hover whitespace-nowrap"
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>Manage Storage</span>
              </button>
            </div>

            <OfflineReadyButton
              status={offlineStatus}
              isCaching={isCachingOffline}
              progress={offlineProgress}
              isOnline={isOnline}
              onLoadOffline={onLoadOffline}
              variant="card"
            />
          </section>

          <hr className="border-ev-border" />

          {/* 5. Appearance & Lyrics Stage */}
          <section aria-labelledby="settings-theme-heading" className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="settings-theme-heading"
                  className="font-display text-base font-semibold text-ev-text"
                >
                  Appearance &amp; Lyrics Stage
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ev-muted">
                  Theme the entire app dynamically from the currently playing song&apos;s cover art, or lock a manual preset.
                </p>
              </div>
              <Palette className="mt-0.5 h-4 w-4 shrink-0 text-ev-accent" aria-hidden="true" />
            </div>

            <div className="space-y-2.5" role="radiogroup" aria-label="Theme selection">
              {/* Featured Adaptive Song Artwork Mode */}
              <button
                type="button"
                role="radio"
                aria-checked={activeTheme === 'dynamic'}
                onClick={() => onSelectTheme('dynamic')}
                className={`flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                  activeTheme === 'dynamic'
                    ? 'border-ev-accent bg-ev-accent/12 text-ev-text'
                    : 'border-ev-border bg-ev-elevated/60 text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 shadow-sm"
                    style={{
                      background: dynamicPalette
                        ? `linear-gradient(135deg, ${dynamicPalette.artPrimary}, ${dynamicPalette.artSecondary})`
                        : 'linear-gradient(135deg, #E8A44C, #C084FC)',
                    }}
                  >
                    <Sparkles
                      className="h-4 w-4"
                      style={{ color: dynamicPalette?.onAccent ?? '#090A0D' }}
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-ev-text">
                      Song Artwork (Auto)
                    </div>
                    <div className="truncate text-xs text-ev-muted">
                      Extracts live colors from the playing song&apos;s image
                    </div>
                  </div>
                </div>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    activeTheme === 'dynamic'
                      ? 'border-ev-accent bg-ev-accent text-ev-on-accent'
                      : 'border-ev-border bg-transparent'
                  }`}
                >
                  {activeTheme === 'dynamic' && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
              </button>

              {/* Optional Manual Presets */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ECHOVAULT_THEMES.filter((t) => !t.isDynamic).map((theme) => {
                  const selected = theme.id === activeTheme;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onSelectTheme(theme.id)}
                      className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        selected
                          ? 'border-ev-accent bg-ev-accent/10 text-ev-text'
                          : 'border-ev-border bg-ev-elevated/60 text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                      }`}
                    >
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-white/15"
                        style={{ backgroundColor: theme.bgSwatch }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: theme.accentSwatch }}
                        />
                      </span>
                      <span className="truncate">{theme.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Combine Music Circle + Lyrics Toggle */}
            <div className="flex items-center justify-between gap-4 rounded-xl border border-ev-border bg-ev-bg/40 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ev-text">
                  Combine Music Circle &amp; Lyrics
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Show the live reactive Music Circle together with synchronized lyrics in the Lyrics tab, Visualizer, and Fullscreen Lyrics.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={combineCircleAndLyrics}
                onClick={onToggleCombineCircleAndLyrics}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  combineCircleAndLyrics
                    ? 'bg-ev-accent'
                    : 'border border-ev-border bg-ev-hover'
                }`}
              >
                <span className="sr-only">Toggle combined Music Circle and Lyrics</span>
                <span
                  className={`inline-block h-5 w-5 transform rounded-full shadow transition-transform ${
                    combineCircleAndLyrics
                      ? 'translate-x-6 bg-ev-on-accent'
                      : 'translate-x-1 bg-ev-muted'
                  }`}
                />
              </button>
            </div>

            {/* iPad Notification & Control Center Live Lyrics Artwork Toggle */}
            <div className="flex items-center justify-between gap-4 rounded-xl border border-ev-border bg-ev-bg/40 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ev-text">
                  Show live lyrics in iPad Control Center &amp; Lock Screen
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Off by default so iPadOS shows the big full-bleed album cover and full Lock Screen background like Files. Turn on to display live synchronized lyrics in place of the cover art.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showLyricsInMediaPlayer}
                onClick={() => onToggleShowLyricsInMediaPlayer(!showLyricsInMediaPlayer)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  showLyricsInMediaPlayer
                    ? 'bg-ev-accent'
                    : 'border border-ev-border bg-ev-hover'
                }`}
              >
                <span className="sr-only">Toggle live lyrics in iPad Control Center and Notification Center</span>
                <span
                  className={`inline-block h-5 w-5 transform rounded-full shadow transition-transform ${
                    showLyricsInMediaPlayer
                      ? 'translate-x-6 bg-ev-on-accent'
                      : 'translate-x-1 bg-ev-muted'
                  }`}
                />
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-ev-border bg-ev-sidebar px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90"
          >
            Done
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
