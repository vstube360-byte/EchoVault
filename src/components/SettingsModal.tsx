import React, { useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { HardDrive, X } from 'lucide-react';
import { LyricsSourceId, TrackRecord } from '../types/music';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { DynamicArtworkPalette, ThemeId } from '../utils/themes';
import { OfflineReadyButton } from './OfflineReadyButton';
import { LyricsSourcesSection } from './settings/LyricsSourcesSection';
import { ImportExportSection } from './settings/ImportExportSection';
import { GeminiRenameStatsSection } from './settings/GeminiRenameStatsSection';
import { BackgroundQueuesSection } from './settings/BackgroundQueuesSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { AboutLegalSection } from './settings/AboutLegalSection';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLyricsSource: LyricsSourceId;
  onSelectDefaultLyricsSource: (sourceId: LyricsSourceId) => void;
  lyricsAutoFallback: boolean;
  onToggleLyricsAutoFallback: (enabled: boolean) => void;
  blockWordLyrics: boolean;
  onToggleBlockWordLyrics: (enabled: boolean) => void;
  skippedLyricsSyncIds: string[];
  currentTrackId?: string | null;
  onToggleSkipLyricsSync: (trackId: string) => void;
  onTriggerImportAudio: () => void;
  onTriggerImportLyrics: () => void;
  zipBusyLabel?: string | null;
  onExportAllZip: () => void;
  onTriggerImportZip: () => void;
  tracks: TrackRecord[];
  hasLyricsMap: Record<string, boolean>;
  isOnline: boolean;
  wordUpgradeCandidateCount?: number;
  isUpgradingWordSync?: boolean;
  onToggleLyricsQueuePause: () => void;
  onRetryMissingLyrics: () => void;
  onUpgradeToWordSync?: () => void;
  onDeleteAllLyrics: () => void;
  onStartArtworkQueue: () => void;
  onToggleArtworkQueuePause: () => void;
  onRetryMissingArtwork: () => void;
  onToggleWaveQueuePause: () => void;
  onRetryMissingWaves: () => void;
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  onLoadOffline: () => void;
  onOpenOfflineStorage: () => void;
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
  blockWordLyrics,
  onToggleBlockWordLyrics,
  skippedLyricsSyncIds,
  currentTrackId = null,
  onToggleSkipLyricsSync,
  onTriggerImportAudio,
  onTriggerImportLyrics,
  zipBusyLabel = null,
  onExportAllZip,
  onTriggerImportZip,
  tracks,
  hasLyricsMap,
  isOnline,
  wordUpgradeCandidateCount = 0,
  isUpgradingWordSync = false,
  onToggleLyricsQueuePause,
  onRetryMissingLyrics,
  onUpgradeToWordSync,
  onDeleteAllLyrics,
  onStartArtworkQueue,
  onToggleArtworkQueuePause,
  onRetryMissingArtwork,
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

  if (!isOpen) return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-[9997] flex items-end justify-center bg-black/65 p-0 backdrop-blur-md sm:items-center sm:p-5"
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

        <div className="ev-scroll flex-1 overflow-y-auto px-6 py-6 space-y-8">
          <LyricsSourcesSection
            defaultLyricsSource={defaultLyricsSource}
            lyricsAutoFallback={lyricsAutoFallback}
            blockWordLyrics={blockWordLyrics}
            storedLyricsCount={Object.keys(hasLyricsMap).length}
            libraryTracks={libraryTracks}
            currentTrackId={currentTrackId}
            skippedLyricsSyncIds={skippedLyricsSyncIds}
            onSelectDefaultLyricsSource={onSelectDefaultLyricsSource}
            onToggleLyricsAutoFallback={onToggleLyricsAutoFallback}
            onToggleBlockWordLyrics={onToggleBlockWordLyrics}
            onToggleSkipLyricsSync={onToggleSkipLyricsSync}
            onDeleteAllLyrics={onDeleteAllLyrics}
          />

          <hr className="border-ev-border" />

          <ImportExportSection
            libraryTrackCount={libraryTracks.length}
            zipBusyLabel={zipBusyLabel}
            onClose={onClose}
            onTriggerImportAudio={onTriggerImportAudio}
            onTriggerImportLyrics={onTriggerImportLyrics}
            onExportAllZip={onExportAllZip}
            onTriggerImportZip={onTriggerImportZip}
          />

          <hr className="border-ev-border" />

          <GeminiRenameStatsSection />

          <hr className="border-ev-border" />

          <BackgroundQueuesSection
            libraryTracks={libraryTracks}
            hasLyricsMap={hasLyricsMap}
            skippedLyricsSyncIds={skippedLyricsSyncIds}
            isOnline={isOnline}
            wordUpgradeCandidateCount={wordUpgradeCandidateCount}
            isUpgradingWordSync={isUpgradingWordSync}
            onToggleLyricsQueuePause={onToggleLyricsQueuePause}
            onRetryMissingLyrics={onRetryMissingLyrics}
            onUpgradeToWordSync={blockWordLyrics ? undefined : onUpgradeToWordSync}
            onStartArtworkQueue={onStartArtworkQueue}
            onToggleArtworkQueuePause={onToggleArtworkQueuePause}
            onRetryMissingArtwork={onRetryMissingArtwork}
            onToggleWaveQueuePause={onToggleWaveQueuePause}
            onRetryMissingWaves={onRetryMissingWaves}
          />

          <hr className="border-ev-border" />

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

          <AppearanceSection
            activeTheme={activeTheme}
            dynamicPalette={dynamicPalette}
            combineCircleAndLyrics={combineCircleAndLyrics}
            showLyricsInMediaPlayer={showLyricsInMediaPlayer}
            onSelectTheme={onSelectTheme}
            onToggleCombineCircleAndLyrics={onToggleCombineCircleAndLyrics}
            onToggleShowLyricsInMediaPlayer={onToggleShowLyricsInMediaPlayer}
          />

          <hr className="border-ev-border" />

          <AboutLegalSection />
        </div>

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
