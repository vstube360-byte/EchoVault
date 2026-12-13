import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Disc3,
  HardDrive,
  Heart,
  Library,
  ListMusic,
  Maximize2,
  Mic2,
  MicVocal,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import {
  BeatAnimationTrack,
  LyricRecord,
  LyricsSourceId,
  NavSection,
  TrackRecord,
} from '../types/music';
import { formatBytes, formatTime } from '../utils/audioMetadata';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { DynamicArtworkPalette, ECHOVAULT_THEMES, ThemeId } from '../utils/themes';
import { ArtworkTile } from './ArtworkTile';
import { BlurredArtworkBackdrop } from './BlurredArtworkBackdrop';
import { CircularWaveStage } from './CircularWaveVisualizer';
import { LyricsView } from './LyricsView';
import { OfflineReadyButton } from './OfflineReadyButton';
import { PWAInstallButton } from './PWAInstallButton';

export type SidebarTab = 'library' | 'lyrics' | 'queue';

interface SidebarProps {
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  isDesktopOpen: boolean;
  onExpandDesktop: () => void;
  onCollapseDesktop: () => void;
  activeSection: NavSection;
  trackCount: number;
  favoriteCount: number;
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
  // Unified Lyrics & Queue props
  queue: TrackRecord[];
  currentIndex: number;
  currentTrack: TrackRecord | null;
  currentLyric: LyricRecord | null;
  preloadedAnimation?: BeatAnimationTrack | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying?: boolean;
  combineCircleAndLyrics: boolean;
  onToggleCombineCircleAndLyrics: () => void;
  onTogglePlay: () => void;
  isFetchingOnlineLyrics?: boolean;
  fetchingSourceLabel?: string | null;
  defaultLyricsSource?: LyricsSourceId;
  failedSources?: LyricsSourceId[];
  onJumpToQueueIndex: (index: number) => void;
  onMoveQueueItem: (fromIdx: number, toIdx: number) => void;
  onRemoveQueueItem: (index: number) => void;
  onClearUpNext: () => void;
  onSeek: (time: number) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  onOpenNowPlaying: () => void;
  onOpenFullscreenLyrics: () => void;
}

function formatTotalDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0m';
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
  return `${secs}s`;
}

export const EchoVaultMark: React.FC<{ className?: string }> = ({ className = 'h-7 w-7' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="16" fill="var(--ev-elevated)" />
    <rect
      x="2"
      y="2"
      width="60"
      height="60"
      rx="14"
      stroke="var(--ev-accent)"
      strokeOpacity="0.35"
      strokeWidth="1.5"
    />
    <path
      d="M16 43V31C16 22.163 23.163 15 32 15C40.837 15 48 22.163 48 31V43"
      stroke="var(--ev-accent)"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
    <path
      d="M22.5 43V31.5C22.5 26.253 26.753 22 32 22C37.247 22 41.5 26.253 41.5 31.5V43"
      stroke="var(--ev-text)"
      strokeOpacity="0.9"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <rect x="30" y="30" width="4" height="13" rx="2" fill="var(--ev-accent)" />
    <path
      d="M13 48H51"
      stroke="var(--ev-text)"
      strokeOpacity="0.28"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeTab,
  onChangeTab,
  isDesktopOpen,
  onExpandDesktop,
  onCollapseDesktop,
  activeSection,
  trackCount,
  favoriteCount,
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
  currentLyric,
  preloadedAnimation = null,
  audioRef,
  isPlaying = false,
  combineCircleAndLyrics,
  onToggleCombineCircleAndLyrics,
  onTogglePlay,
  isFetchingOnlineLyrics = false,
  fetchingSourceLabel = null,
  defaultLyricsSource = 'lrclib',
  failedSources = [],
  onJumpToQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearUpNext,
  onSeek,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenNowPlaying,
  onOpenFullscreenLyrics,
}) => {
  const [historyExpanded, setHistoryExpanded] = useState(false);

  const browseItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'songs', label: 'Songs', icon: Music2, count: trackCount },
    { id: 'albums', label: 'Albums', icon: Disc3 },
    { id: 'artists', label: 'Artists', icon: Mic2 },
    { id: 'recent', label: 'Recently Added', icon: Clock },
    { id: 'favorites', label: 'Favorites', icon: Heart, count: favoriteCount },
  ];

  const vaultItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    meta?: string;
  }> = [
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
    { id: 'lyrics', label: 'Lyrics', icon: MicVocal },
    {
      id: 'queue',
      label: 'Queue',
      icon: ListMusic,
      count: queue.length > 0 ? queue.length : undefined,
    },
  ];

  const activeThemeObj =
    ECHOVAULT_THEMES.find((t) => t.id === activeTheme) ?? ECHOVAULT_THEMES[0];

  const { historyItems, upNextItems, upNextSeconds } = useMemo(() => {
    if (queue.length === 0 || currentIndex < 0) {
      return {
        historyItems: [] as Array<{ track: TrackRecord; idx: number }>,
        upNextItems: queue.map((track, idx) => ({ track, idx })),
        upNextSeconds: queue.reduce((sum, t) => sum + (t.duration || 0), 0),
      };
    }
    const history: Array<{ track: TrackRecord; idx: number }> = [];
    const upNext: Array<{ track: TrackRecord; idx: number }> = [];
    let seconds = 0;

    for (let i = 0; i < queue.length; i++) {
      if (i < currentIndex) {
        history.push({ track: queue[i], idx: i });
      } else if (i > currentIndex) {
        upNext.push({ track: queue[i], idx: i });
        seconds += queue[i].duration || 0;
      }
    }
    return { historyItems: history, upNextItems: upNext, upNextSeconds: seconds };
  }, [queue, currentIndex]);

  const renderCollapsedRail = () => (
    <aside
      aria-label="Collapsed navigation rail"
      className="hidden h-full min-h-0 w-[68px] shrink-0 flex-col items-center border-r border-ev-border bg-ev-sidebar select-none transition-colors duration-200 lg:flex"
    >
      {/* Top Expand Trigger */}
      <div className="pt-safe flex shrink-0 flex-col items-center gap-2 pb-3">
        <button
          type="button"
          onClick={onExpandDesktop}
          className="group relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
          aria-label="Expand sidebar"
          title="Expand sidebar"
        >
          <PanelLeftOpen className="h-5 w-5 text-ev-accent" />
        </button>
      </div>

      {/* Quick Lyrics & Queue Mode Jumps */}
      <div className="flex shrink-0 flex-col items-center gap-1 border-y border-ev-border py-2.5 w-full px-2.5">
        <button
          type="button"
          onClick={() => {
            onChangeTab('lyrics');
            onExpandDesktop();
          }}
          className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            activeTab === 'lyrics'
              ? 'bg-ev-hover text-ev-accent'
              : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
          }`}
          aria-label="Open Lyrics"
          title="Open Lyrics (L)"
        >
          <MicVocal className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab('queue');
            onExpandDesktop();
          }}
          className={`relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            activeTab === 'queue'
              ? 'bg-ev-hover text-ev-accent'
              : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
          }`}
          aria-label="Open Queue"
          title={`Open Queue${queue.length > 0 ? ` (${queue.length})` : ''}`}
        >
          <ListMusic className="h-4 w-4" />
        </button>
      </div>

      {/* Library Section Shortcuts */}
      <nav
        className="ev-scroll flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-3 px-2.5 w-full"
        aria-label="Quick library sections"
      >
        {[...browseItems, ...vaultItems].map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                isActive
                  ? 'bg-ev-hover text-ev-accent'
                  : 'text-ev-muted hover:bg-ev-hover/70 hover:text-ev-text'
              }`}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              title={item.label}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </nav>

      {/* Bottom Import Shortcut */}
      <div className="shrink-0 border-t border-ev-border p-3">
        <button
          type="button"
          onClick={onTriggerImportAudio}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl bg-ev-accent text-ev-on-accent transition-opacity hover:opacity-90"
          aria-label="Import Music"
          title="Import Music"
        >
          <Upload className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );

  const renderSidebarContent = (scope: 'desktop' | 'mobile') => (
    <aside className="flex h-full min-h-0 w-[308px] lg:w-[324px] xl:w-[348px] shrink-0 flex-col border-r border-ev-border bg-ev-sidebar select-none transition-colors duration-200">
      {/* Aligned Brand Header (matches main workspace top bar safe-area & vertical rhythm) */}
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

      {/* Unified 3-Way Studio Mode Switcher: Library | Lyrics | Queue */}
      <div className="shrink-0 border-b border-ev-border px-4 pb-3">
        <div
          className="grid grid-cols-3 gap-1 rounded-xl bg-ev-hover p-1"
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

      {/* Active Sidebar Pane (strict min-h-0 flex containment for iPadOS Safari scrolling) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'library' && (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Primary Import Action */}
            <div className="shrink-0 px-4 pt-4 pb-3">
              <motion.button
                type="button"
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  onTriggerImportAudio();
                  onCloseMobile();
                }}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-ev-accent px-4 py-2.5 text-sm font-semibold text-ev-on-accent shadow-sm transition-opacity hover:opacity-92 whitespace-nowrap"
              >
                <Upload className="h-4 w-4 shrink-0" />
                <span>Import Music</span>
              </motion.button>
            </div>

            {/* Scrollable Library & Vault Navigation */}
            <nav
              className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-3 pb-4"
              aria-label="Library navigation"
            >
              <div className="px-3 pt-1 pb-1.5 text-xs font-medium text-ev-muted/90">Browse</div>
              <ul className="space-y-0.5">
                {browseItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          onCloseMobile();
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors active:scale-[0.99] ${
                          isActive
                            ? 'text-ev-text'
                            : 'text-ev-muted hover:bg-ev-hover/65 hover:text-ev-text'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId={`sidebar-active-pill-${scope}`}
                            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                            className="pointer-events-none absolute inset-0 rounded-xl bg-ev-hover"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10 flex min-w-0 items-center gap-3">
                          <Icon
                            className={`h-4 w-4 shrink-0 transition-colors ${
                              isActive ? 'text-ev-accent' : 'text-ev-muted'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {typeof item.count === 'number' && (
                          <span className="relative z-10 shrink-0 font-mono-tabular text-xs text-ev-muted/85">
                            {item.count}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="my-3.5 mx-3 border-t border-ev-border" aria-hidden="true" />

              <div className="px-3 pb-1.5 text-xs font-medium text-ev-muted/90">Vault</div>
              <ul className="space-y-0.5">
                {vaultItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          onCloseMobile();
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors active:scale-[0.99] ${
                          isActive
                            ? 'text-ev-text'
                            : 'text-ev-muted hover:bg-ev-hover/65 hover:text-ev-text'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId={`sidebar-active-pill-${scope}`}
                            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                            className="pointer-events-none absolute inset-0 rounded-xl bg-ev-hover"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10 flex min-w-0 items-center gap-3">
                          <Icon
                            className={`h-4 w-4 shrink-0 transition-colors ${
                              isActive ? 'text-ev-accent' : 'text-ev-muted'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.meta && (
                          <span className="relative z-10 shrink-0 font-mono-tabular text-xs text-ev-muted/85">
                            {item.meta}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {/* Streamlined Footer: Compact Inline Theme Strip + Offline Readiness */}
            <div
              className={`shrink-0 space-y-2.5 border-t border-ev-border px-4 pt-3 ${
                scope === 'mobile' ? 'pb-safe-sm' : 'pb-3.5'
              }`}
            >
              {/* Single-row compact theme switcher (Adaptive Song Artwork + optional presets) */}
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[11px] font-medium text-ev-muted">
                  {activeTheme === 'dynamic' ? 'Song Artwork (Live)' : activeThemeObj.name}
                </span>
                <div
                  className="flex shrink-0 items-center gap-1"
                  role="radiogroup"
                  aria-label="UI Theme"
                >
                  {ECHOVAULT_THEMES.map((theme) => {
                    const selected = theme.id === activeTheme;
                    const isDynamic = Boolean(theme.isDynamic);
                    const bgSwatch =
                      isDynamic && dynamicPalette ? dynamicPalette.bg : theme.bgSwatch;
                    const accentSwatch =
                      isDynamic && dynamicPalette ? dynamicPalette.artPrimary : theme.accentSwatch;
                    const secondarySwatch =
                      isDynamic && dynamicPalette ? dynamicPalette.artSecondary : theme.accentSwatch;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={
                          isDynamic
                            ? 'Song Artwork live dynamic theme'
                            : `${theme.name} theme (${theme.mode})`
                        }
                        title={
                          isDynamic
                            ? 'Song Artwork — adapts entire app to playing cover art'
                            : `${theme.name} (${theme.mode === 'light' ? 'Light' : 'Dark'})`
                        }
                        onClick={() => onSelectTheme(theme.id)}
                        className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-transform active:scale-90 ${
                          selected
                            ? 'border-ev-accent ring-2 ring-ev-accent/35 scale-105'
                            : 'border-ev-border hover:scale-105 hover:border-ev-muted/70'
                        }`}
                        style={{ backgroundColor: bgSwatch }}
                      >
                        <span
                          className="flex h-3.5 w-3.5 items-center justify-center rounded-full"
                          style={{
                            background: isDynamic
                              ? `linear-gradient(135deg, ${accentSwatch}, ${secondarySwatch})`
                              : accentSwatch,
                          }}
                        >
                          {selected ? (
                            <Check
                              className="h-2.5 w-2.5"
                              style={{
                                color: isDynamic
                                  ? dynamicPalette?.onAccent ?? '#090A0D'
                                  : theme.mode === 'light'
                                    ? '#FFFFFF'
                                    : '#090A0D',
                              }}
                              strokeWidth={3}
                            />
                          ) : isDynamic ? (
                            <Sparkles
                              className="h-2.5 w-2.5"
                              style={{ color: dynamicPalette?.onAccent ?? '#090A0D' }}
                            />
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <OfflineReadyButton
                status={offlineStatus}
                isCaching={isCachingOffline}
                progress={offlineProgress}
                isOnline={isOnline}
                onLoadOffline={onLoadOffline}
                variant="sidebar"
              />
              <PWAInstallButton />
            </div>
          </div>
        )}

        {activeTab === 'lyrics' && (
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {currentTrack ? (
              <>
                {/* Extremely blurred album artwork canvas behind the entire Lyrics pane */}
                <BlurredArtworkBackdrop
                  artworkUrl={currentTrack.artworkUrl}
                  dominantColor={currentTrack.dominantColor}
                  palette={dynamicPalette}
                  isPlaying={isPlaying}
                  intensity="sidebar"
                />

                {/* Compact Now Playing Context Strip with Play/Pause, Combine Circle, & Fullscreen */}
                <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.1] bg-black/28 px-4 py-2.5 text-[#F5F3EE]">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenNowPlaying();
                      onCloseMobile();
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                    title="Open Now Playing"
                  >
                    <ArtworkTile
                      src={currentTrack.artworkUrl}
                      alt={currentTrack.title}
                      dominantColor={currentTrack.dominantColor}
                      iconSize="sm"
                      className="h-10 w-10 shrink-0 rounded-lg shadow-md ring-1 ring-white/15"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-white">
                        {currentTrack.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-white/70">
                        {currentTrack.artist}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={onTogglePlay}
                      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-white transition-colors hover:bg-white/12"
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      title={isPlaying ? 'Pause' : 'Play'}
                    >
                      {isPlaying ? (
                        <Pause className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onToggleCombineCircleAndLyrics}
                      aria-pressed={combineCircleAndLyrics}
                      className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                        combineCircleAndLyrics
                          ? 'bg-ev-accent/25 text-ev-accent ring-1 ring-ev-accent/45'
                          : 'text-white/75 hover:bg-white/12 hover:text-white'
                      }`}
                      aria-label={
                        combineCircleAndLyrics
                          ? 'Hide Music Circle in Lyrics tab'
                          : 'Combine Music Circle with Lyrics tab'
                      }
                      title={
                        combineCircleAndLyrics
                          ? 'Music Circle combined (click to hide)'
                          : 'Combine Music Circle + Lyrics'
                      }
                    >
                      <Waves className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenFullscreenLyrics();
                        onCloseMobile();
                      }}
                      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/12 hover:text-white"
                      aria-label="Open fullscreen lyrics"
                      title="Fullscreen Lyrics"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Optional Combined Music Circle Stage inside Lyrics Tab */}
                {combineCircleAndLyrics && audioRef && (
                  <div className="relative z-10 flex h-[196px] shrink-0 items-center justify-center border-b border-white/[0.08] px-3 py-2">
                    <CircularWaveStage
                      isActive={
                        activeTab === 'lyrics' &&
                        (scope === 'desktop' ? isDesktopOpen : isOpenMobile)
                      }
                      track={currentTrack}
                      audioRef={audioRef}
                      preloadedAnimation={preloadedAnimation}
                      isPlaying={isPlaying}
                      visualMode="drift"
                      themeId="track"
                      accentColorOverride={dynamicPalette?.artPrimary}
                      maxStageSize={204}
                    />
                  </div>
                )}

                {/* Live Lyrics Body over Extremely Blurred Artwork */}
                <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden p-4">
                  <LyricsView
                    track={currentTrack}
                    lyric={currentLyric}
                    audioRef={audioRef}
                    isPlaying={isPlaying}
                    isFetchingOnlineLyrics={isFetchingOnlineLyrics}
                    fetchingSourceLabel={fetchingSourceLabel}
                    defaultLyricsSource={defaultLyricsSource}
                    failedSources={failedSources}
                    onSeek={onSeek}
                    onImportLyricFile={onImportLyricFile}
                    onFetchOnlineLyrics={onFetchOnlineLyrics}
                    onUpdateOffset={onUpdateOffset}
                    onRemoveLyrics={onRemoveLyrics}
                    onOpenSyncEditor={onOpenSyncEditor}
                    onOpenFullscreenLyrics={() => {
                      onOpenFullscreenLyrics();
                      onCloseMobile();
                    }}
                    compact
                    cinemaMode
                  />
                </div>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
                  <MicVocal className="h-5 w-5 text-ev-accent" />
                </div>
                <p className="text-sm font-medium text-ev-text">No song playing</p>
                <p className="mt-1 text-xs leading-relaxed text-ev-muted">
                  Play any track from your library to view synchronized lyrics here.
                </p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'queue' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {queue.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
                  <ListMusic className="h-5 w-5 text-ev-accent" />
                </div>
                <p className="text-sm font-medium text-ev-text">Queue is empty</p>
                <p className="mt-1 text-xs leading-relaxed text-ev-muted">
                  Select a song or album to build your listening queue.
                </p>
              </div>
            ) : (
              <div className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-4 py-3.5">
                {/* Pinned Now Playing Track */}
                {currentTrack && (
                  <section aria-label="Now playing">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="text-xs font-medium text-ev-muted">Now Playing</span>
                      <span className="font-mono-tabular text-[11px] text-ev-muted">
                        {formatTime(currentTrack.duration)}
                      </span>
                    </div>
                    <div
                      onClick={onTogglePlay}
                      className="flex cursor-pointer items-center gap-3 rounded-xl border border-ev-accent/30 bg-ev-accent/10 p-2.5 transition-colors hover:bg-ev-accent/14"
                    >
                      <ArtworkTile
                        src={currentTrack.artworkUrl}
                        alt={currentTrack.title}
                        dominantColor={currentTrack.dominantColor}
                        iconSize="sm"
                        className="h-11 w-11 shrink-0 rounded-lg shadow-sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`ev-eq shrink-0 ${
                              isPlaying ? 'ev-eq--playing' : 'ev-eq--paused'
                            }`}
                            aria-hidden="true"
                          >
                            <span className="ev-eq-bar" />
                            <span className="ev-eq-bar" />
                            <span className="ev-eq-bar" />
                          </span>
                          <span className="truncate text-xs font-semibold text-ev-accent">
                            {currentTrack.title}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-ev-muted">
                          {currentTrack.artist}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onChangeTab('lyrics');
                        }}
                        className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent"
                        aria-label="View lyrics for current track"
                        title="View Lyrics"
                      >
                        <MicVocal className="h-4 w-4" />
                      </button>
                    </div>
                  </section>
                )}

                {/* Up Next Section */}
                <section aria-label="Up next" className={currentTrack ? 'mt-5' : ''}>
                  <div className="mb-2 flex items-center justify-between gap-2 px-1">
                    <div className="flex min-w-0 items-center gap-1.5 text-xs">
                      <span className="font-medium text-ev-text whitespace-nowrap">Up Next</span>
                      {upNextItems.length > 0 && (
                        <>
                          <span className="text-ev-muted/60" aria-hidden="true">
                            ·
                          </span>
                          <span className="truncate font-mono-tabular text-[11px] text-ev-muted">
                            {upNextItems.length} · {formatTotalDuration(upNextSeconds)}
                          </span>
                        </>
                      )}
                    </div>
                    {upNextItems.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearUpNext}
                        className="min-h-[32px] shrink-0 cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent whitespace-nowrap"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {upNextItems.length === 0 ? (
                    <p className="rounded-xl border border-ev-border/70 bg-ev-surface/40 px-3.5 py-4 text-center text-xs text-ev-muted">
                      End of queue — add songs from your library to keep listening.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {upNextItems.map(({ track: item, idx }, pos) => (
                        <div
                          key={`${item.id}_${idx}`}
                          onClick={() => onJumpToQueueIndex(idx)}
                          className="group flex min-h-[54px] cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-ev-hover"
                        >
                          <ArtworkTile
                            src={item.artworkUrl}
                            alt={item.title}
                            dominantColor={item.dominantColor}
                            iconSize="sm"
                            className="h-10 w-10 shrink-0 rounded-lg"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-ev-text">
                              {item.title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ev-muted">
                              <span className="truncate">{item.artist}</span>
                              <span aria-hidden="true">·</span>
                              <span className="shrink-0 font-mono-tabular">
                                {formatTime(item.duration)}
                              </span>
                            </div>
                          </div>

                          <div
                            className="flex shrink-0 items-center gap-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {pos > 0 && (
                              <button
                                type="button"
                                onClick={() => onMoveQueueItem(idx, idx - 1)}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-ev-elevated hover:text-ev-text"
                                aria-label={`Move ${item.title} up`}
                                title="Move up"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {idx < queue.length - 1 && (
                              <button
                                type="button"
                                onClick={() => onMoveQueueItem(idx, idx + 1)}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-ev-elevated hover:text-ev-text"
                                aria-label={`Move ${item.title} down`}
                                title="Move down"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onRemoveQueueItem(idx)}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-red-500/15 hover:text-red-400"
                              aria-label={`Remove ${item.title} from queue`}
                              title="Remove"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Collapsible Previously Played History */}
                {historyItems.length > 0 && (
                  <section aria-label="Previously played" className="mt-5 border-t border-ev-border pt-3">
                    <button
                      type="button"
                      onClick={() => setHistoryExpanded((v) => !v)}
                      className="flex min-h-[36px] w-full cursor-pointer items-center justify-between rounded-lg px-1.5 text-xs font-medium text-ev-muted transition-colors hover:text-ev-text"
                      aria-expanded={historyExpanded}
                    >
                      <span className="flex items-center gap-1.5">
                        {historyExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>Previously Played</span>
                      </span>
                      <span className="font-mono-tabular text-[11px]">{historyItems.length}</span>
                    </button>

                    {historyExpanded && (
                      <div className="mt-1.5 space-y-1">
                        {historyItems.map(({ track: item, idx }) => (
                          <div
                            key={`${item.id}_hist_${idx}`}
                            onClick={() => onJumpToQueueIndex(idx)}
                            className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 opacity-75 transition-all hover:bg-ev-hover hover:opacity-100"
                          >
                            <ArtworkTile
                              src={item.artworkUrl}
                              alt={item.title}
                              dominantColor={item.dominantColor}
                              iconSize="sm"
                              className="h-9 w-9 shrink-0 rounded-lg"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-ev-text">
                                {item.title}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-ev-muted">
                                {item.artist} ·{' '}
                                <span className="font-mono-tabular">
                                  {formatTime(item.duration)}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop / iPad Landscape Persistent Unified Sidebar OR Sleek 68px Icon Rail */}
      {isDesktopOpen ? (
        <div className="hidden h-full min-h-0 shrink-0 lg:flex">
          {renderSidebarContent('desktop')}
        </div>
      ) : (
        renderCollapsedRail()
      )}

      {/* Portrait / Narrow Drawer Overlay */}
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
