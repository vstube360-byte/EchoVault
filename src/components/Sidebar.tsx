import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Clock,
  Disc3,
  FolderPlus,
  HardDrive,
  Heart,
  ListMusic,
  Mic2,
  Music2,
  Palette,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { NavSection, PlaylistRecord } from '../types/music';
import { formatBytes } from '../utils/audioMetadata';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';
import { ECHOVAULT_THEMES, ThemeId } from '../utils/themes';
import { OfflineReadyButton } from './OfflineReadyButton';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeSection: NavSection;
  selectedPlaylistId: string | null;
  playlists: PlaylistRecord[];
  trackCount: number;
  favoriteCount: number;
  trashCount: number;
  totalVaultBytes: number;
  activeTheme: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  isOnline: boolean;
  onLoadOffline: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectSection: (section: NavSection) => void;
  onSelectPlaylist: (playlistId: string) => void;
  onCreatePlaylist: (name: string) => void;
  onTriggerImportAudio: () => void;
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
    <path d="M13 48H51" stroke="var(--ev-text)" strokeOpacity="0.28" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeSection,
  selectedPlaylistId,
  playlists,
  trackCount,
  favoriteCount,
  trashCount,
  totalVaultBytes,
  activeTheme,
  onSelectTheme,
  offlineStatus,
  isCachingOffline,
  offlineProgress,
  isOnline,
  onLoadOffline,
  isOpenMobile,
  onCloseMobile,
  onSelectSection,
  onSelectPlaylist,
  onCreatePlaylist,
  onTriggerImportAudio,
}) => {
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const handleSubmitPlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
    setCreatingPlaylist(false);
  };

  const navItems: Array<{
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
    {
      id: 'trash',
      label: 'Recycle Bin',
      icon: Trash2,
      count: trashCount > 0 ? trashCount : undefined,
    },
  ];

  const activeThemeObj = ECHOVAULT_THEMES.find((t) => t.id === activeTheme) ?? ECHOVAULT_THEMES[0];

  const renderSidebarContent = (pillScope: 'desktop' | 'mobile') => (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-ev-border bg-ev-sidebar select-none transition-colors duration-200">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <div className="flex items-center gap-3">
          <EchoVaultMark className="h-8 w-8 shrink-0" />
          <span className="font-display text-lg font-semibold tracking-tight text-ev-text whitespace-nowrap">
            EchoVault
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Primary Import Action */}
      <div className="px-4 pb-4">
        <motion.button
          type="button"
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => {
            onTriggerImportAudio();
            onCloseMobile();
          }}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-ev-accent px-4 py-2.5 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 whitespace-nowrap"
        >
          <Upload className="h-4 w-4 shrink-0" />
          <span>Import Music</span>
        </motion.button>
      </div>

      {/* Scrollable Navigation */}
      <nav className="ev-scroll flex-1 overflow-y-auto px-3 pb-4" aria-label="Library navigation">
        <div className="px-2.5 pb-1.5 text-xs font-medium text-ev-muted">Library</div>
        <ul className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id && !selectedPlaylistId;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    onSelectSection(item.id);
                    onCloseMobile();
                  }}
                  className={`relative flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors active:scale-[0.99] ${
                    isActive
                      ? 'text-ev-text'
                      : 'text-ev-muted hover:bg-ev-hover/60 hover:text-ev-text'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId={`sidebar-active-pill-${pillScope}`}
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="pointer-events-none absolute inset-0 rounded-xl bg-ev-hover"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-3 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors ${
                        isActive ? 'text-ev-accent' : 'text-ev-muted'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && (
                    <span className="relative z-10 font-mono-tabular text-xs text-ev-muted/85">
                      {item.count}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {/* Playlists Section */}
        <div className="mt-6 flex items-center justify-between px-2.5 pb-1.5">
          <button
            type="button"
            onClick={() => {
              onSelectSection('playlists');
              onCloseMobile();
            }}
            className="text-xs font-medium text-ev-muted hover:text-ev-text"
          >
            Playlists
          </button>
          <button
            type="button"
            onClick={() => setCreatingPlaylist((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
            aria-label="Create playlist"
            title="New playlist"
          >
            <Plus className={`h-4 w-4 transition-transform duration-200 ${creatingPlaylist ? 'rotate-45' : ''}`} />
          </button>
        </div>

        <AnimatePresence initial={false}>
          {creatingPlaylist && (
            <motion.form
              initial={{ opacity: 0, height: 0, marginBottom: 0 }}
              animate={{ opacity: 1, height: 'auto', marginBottom: 8 }}
              exit={{ opacity: 0, height: 0, marginBottom: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onSubmit={handleSubmitPlaylist}
              className="overflow-hidden px-1.5"
            >
              <div className="flex items-center gap-1.5 rounded-xl border border-ev-accent/45 bg-ev-elevated p-1.5">
                <input
                  type="text"
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  placeholder="Playlist name..."
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent px-2 py-1 text-xs text-ev-text placeholder:text-ev-muted/65 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-ev-accent px-2.5 py-1 text-xs font-semibold text-ev-on-accent transition-transform active:scale-95"
                >
                  Add
                </button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>

        <ul className="space-y-0.5">
          {playlists.length === 0 ? (
            <li>
              <button
                type="button"
                onClick={() => setCreatingPlaylist(true)}
                className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-xs text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              >
                <FolderPlus className="h-4 w-4 shrink-0" />
                <span>Create first playlist</span>
              </button>
            </li>
          ) : (
            playlists.map((pl) => {
              const isSelected = activeSection === 'playlists' && selectedPlaylistId === pl.id;
              return (
                <li key={pl.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPlaylist(pl.id);
                      onCloseMobile();
                    }}
                    className={`relative flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition-colors active:scale-[0.99] ${
                      isSelected
                        ? 'font-medium text-ev-text'
                        : 'text-ev-muted hover:bg-ev-hover/60 hover:text-ev-text'
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId={`sidebar-active-pill-${pillScope}`}
                        transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                        className="pointer-events-none absolute inset-0 rounded-xl bg-ev-hover"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-3 truncate">
                      <ListMusic
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          isSelected ? 'text-ev-accent' : 'text-ev-muted/85'
                        }`}
                      />
                      <span className="truncate">{pl.name}</span>
                    </span>
                    <span className="relative z-10 font-mono-tabular text-xs text-ev-muted/80">
                      {pl.trackIds.length}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        {/* Storage & Offline Vault */}
        <div className="mt-6 px-2.5 pb-1.5 text-xs font-medium text-ev-muted">Vault</div>
        <button
          type="button"
          onClick={() => {
            onSelectSection('storage');
            onCloseMobile();
          }}
          className={`relative flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors active:scale-[0.99] ${
            activeSection === 'storage'
              ? 'text-ev-text'
              : 'text-ev-muted hover:bg-ev-hover/60 hover:text-ev-text'
          }`}
        >
          {activeSection === 'storage' && (
            <motion.span
              layoutId={`sidebar-active-pill-${pillScope}`}
              transition={{ type: 'spring', stiffness: 460, damping: 36 }}
              className="pointer-events-none absolute inset-0 rounded-xl bg-ev-hover"
              aria-hidden="true"
            />
          )}
          <span className="relative z-10 flex items-center gap-3 truncate">
            <HardDrive
              className={`h-4 w-4 shrink-0 transition-colors ${
                activeSection === 'storage' ? 'text-ev-accent' : 'text-ev-muted'
              }`}
            />
            <span className="truncate">Offline Storage</span>
          </span>
          <span className="relative z-10 font-mono-tabular text-xs text-ev-muted">
            {formatBytes(totalVaultBytes)}
          </span>
        </button>

        {/* 6 UI Themes Switcher */}
        <div className="mt-6 px-2.5">
          <div className="flex items-center justify-between pb-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-ev-muted">
              <Palette className="h-3.5 w-3.5 text-ev-accent" />
              <span>Theme</span>
            </span>
            <span className="text-[11px] font-medium text-ev-text truncate max-w-[120px]">
              {activeThemeObj.name}
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="UI Theme">
            {ECHOVAULT_THEMES.map((theme) => {
              const selected = theme.id === activeTheme;
              return (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${theme.name} theme (${theme.mode})`}
                  title={`${theme.name} (${theme.mode === 'light' ? 'Light' : 'Dark'})`}
                  onClick={() => onSelectTheme(theme.id)}
                  className={`group relative flex h-9 w-full items-center justify-center rounded-xl border transition-all active:scale-95 ${
                    selected
                      ? 'border-ev-accent ring-2 ring-ev-accent/40'
                      : 'border-ev-border hover:border-ev-muted/60 hover:scale-105'
                  }`}
                  style={{ backgroundColor: theme.bgSwatch }}
                >
                  <span
                    className="flex h-4 w-4 items-center justify-center rounded-full shadow-sm transition-transform group-hover:scale-110"
                    style={{ backgroundColor: theme.accentSwatch }}
                  >
                    {selected && (
                      <Check
                        className="h-2.5 w-2.5"
                        style={{ color: theme.mode === 'light' ? '#FFFFFF' : '#090A0D' }}
                        strokeWidth={3}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Bottom Offline Ready + Install Slot */}
      <div className="border-t border-ev-border p-4 space-y-2">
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
    </aside>
  );

  return (
    <>
      {/* Desktop / iPad Landscape Persistent Split-View Sidebar */}
      <div className="hidden lg:block h-full">{renderSidebarContent('desktop')}</div>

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
              className="relative z-10 h-full"
            >
              {renderSidebarContent('mobile')}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});
