import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Clock,
  Disc3,
  HardDrive,
  Library,
  ListMusic,
  ListPlus,
  Mic2,
  Music2,
  PanelLeftClose,
  Trash2,
  X,
} from 'lucide-react';
import { NavSection, TrackRecord } from '../types/music';
import { formatBytes } from '../utils/audioMetadata';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { DynamicArtworkPalette, ThemeId } from '../utils/themes';
import { EchoVaultMark, SidebarTab } from './sidebar/EchoVaultMark';
import { SidebarCollapsedRail, SidebarNavItem } from './sidebar/SidebarCollapsedRail';
import { SidebarLibraryPane } from './sidebar/SidebarLibraryPane';
import { SidebarQueuePane } from './sidebar/SidebarQueuePane';

export { EchoVaultMark };
export type { SidebarTab };

interface SidebarProps {
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  isDesktopOpen: boolean;
  onExpandDesktop: () => void;
  onCollapseDesktop: () => void;
  activeSection: NavSection;
  trackCount: number;
  playlistCount: number;
  trashCount: number;
  totalVaultBytes: number;
  activeTheme: ThemeId;
  dynamicPalette?: DynamicArtworkPalette | null;
  onSelectTheme: (theme: ThemeId) => void;
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  isOnline: boolean;
  onLoadOffline: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectSection: (section: NavSection) => void;
  onTriggerImportAudio: () => void;
  queue: TrackRecord[];
  currentIndex: number;
  currentTrack: TrackRecord | null;
  isPlaying?: boolean;
  onTogglePlay: () => void;
  onJumpToQueueIndex: (index: number) => void;
  onMoveQueueItem: (fromIdx: number, toIdx: number) => void;
  onRemoveQueueItem: (index: number) => void;
  onClearUpNext: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeTab,
  onChangeTab,
  isDesktopOpen,
  onExpandDesktop,
  onCollapseDesktop,
  activeSection,
  trackCount,
  playlistCount,
  trashCount,
  totalVaultBytes,
  activeTheme,
  dynamicPalette = null,
  onSelectTheme,
  offlineStatus,
  isCachingOffline,
  offlineProgress,
  isOnline,
  onLoadOffline,
  isOpenMobile,
  onCloseMobile,
  onSelectSection,
  onTriggerImportAudio,
  queue,
  currentIndex,
  currentTrack,
  isPlaying = false,
  onTogglePlay,
  onJumpToQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearUpNext,
}) => {
  const browseItems: SidebarNavItem[] = [
    { id: 'songs', label: 'Songs', icon: Music2, count: trackCount },
    { id: 'albums', label: 'Albums', icon: Disc3 },
    { id: 'artists', label: 'Artists', icon: Mic2 },
    { id: 'playlists', label: 'Playlists', icon: ListPlus, count: playlistCount },
    { id: 'recent', label: 'Recently Added', icon: Clock },
  ];

  const vaultItems: SidebarNavItem[] = [
    {
      id: 'storage',
      label: 'Offline Storage',
      icon: HardDrive,
      meta: formatBytes(totalVaultBytes),
    },
    {
      id: 'trash',
      label: 'Recycle Bin',
      icon: Trash2,
      meta: trashCount > 0 ? String(trashCount) : undefined,
    },
  ];

  const sidebarTabs: Array<{
    id: SidebarTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'library', label: 'Library', icon: Library },
    {
      id: 'queue',
      label: 'Queue',
      icon: ListMusic,
      count: queue.length > 0 ? queue.length : undefined,
    },
  ];

  const renderSidebarContent = (scope: 'desktop' | 'mobile') => (
    <aside className="flex h-full min-h-0 w-[308px] lg:w-[324px] xl:w-[348px] shrink-0 flex-col border-r border-ev-border bg-ev-sidebar select-none transition-colors duration-200">
      <div className="pt-safe flex shrink-0 items-center justify-between gap-2 px-4 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <EchoVaultMark className="h-8 w-8 shrink-0" />
          <span className="font-display text-lg font-semibold tracking-tight text-ev-text whitespace-nowrap">
            EchoVault
          </span>
        </div>

        {scope === 'desktop' ? (
          <button
            type="button"
            onClick={onCollapseDesktop}
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            aria-label="Collapse to icon rail"
            title="Collapse to icon rail"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onCloseMobile}
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="shrink-0 border-b border-ev-border px-4 pb-3">
        <div
          className="grid grid-cols-2 gap-1 rounded-xl bg-ev-hover p-1"
          role="tablist"
          aria-label="Sidebar mode"
        >
          {sidebarTabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onChangeTab(tab.id)}
                className={`relative flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  isSelected ? 'text-ev-text' : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId={`unified-sidebar-tab-${scope}`}
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-ev-elevated shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
                    isSelected ? 'text-ev-accent' : 'text-ev-muted'
                  }`}
                />
                <span className="relative z-10">{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className="relative z-10 font-mono-tabular text-[10px] text-ev-muted">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'library' && (
          <SidebarLibraryPane
            scope={scope}
            activeSection={activeSection}
            browseItems={browseItems}
            vaultItems={vaultItems}
            activeTheme={activeTheme}
            dynamicPalette={dynamicPalette}
            offlineStatus={offlineStatus}
            isCachingOffline={isCachingOffline}
            offlineProgress={offlineProgress}
            isOnline={isOnline}
            onSelectTheme={onSelectTheme}
            onLoadOffline={onLoadOffline}
            onSelectSection={onSelectSection}
            onTriggerImportAudio={onTriggerImportAudio}
            onCloseMobile={onCloseMobile}
          />
        )}

        {activeTab === 'queue' && (
          <SidebarQueuePane
            queue={queue}
            currentIndex={currentIndex}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            onTogglePlay={onTogglePlay}
            onJumpToQueueIndex={onJumpToQueueIndex}
            onMoveQueueItem={onMoveQueueItem}
            onRemoveQueueItem={onRemoveQueueItem}
            onClearUpNext={onClearUpNext}
          />
        )}
      </div>
    </aside>
  );

  return (
    <>
      {isDesktopOpen ? (
        <div className="hidden h-full min-h-0 shrink-0 lg:flex">
          {renderSidebarContent('desktop')}
        </div>
      ) : (
        <SidebarCollapsedRail
          activeTab={activeTab}
          activeSection={activeSection}
          queueLength={queue.length}
          navItems={[...browseItems, ...vaultItems]}
          onExpandDesktop={onExpandDesktop}
          onChangeTab={onChangeTab}
          onSelectSection={onSelectSection}
          onTriggerImportAudio={onTriggerImportAudio}
        />
      )}

      <AnimatePresence>
        {isOpenMobile && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/65 backdrop-blur-sm"
              onClick={onCloseMobile}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="relative z-10 flex h-full min-h-0"
            >
              {renderSidebarContent('mobile')}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});
