import React from 'react';
import { motion } from 'motion/react';
import { Check, Sparkles, Upload } from 'lucide-react';
import { NavSection } from '../../types/music';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../../utils/offlineCache';
import { DynamicArtworkPalette, ECHOVAULT_THEMES, ThemeId } from '../../utils/themes';
import { OfflineReadyButton } from '../OfflineReadyButton';
import { PWAInstallButton } from '../PWAInstallButton';
import { SidebarNavItem } from './SidebarCollapsedRail';

interface SidebarLibraryPaneProps {
  scope: 'desktop' | 'mobile';
  activeSection: NavSection;
  browseItems: SidebarNavItem[];
  vaultItems: SidebarNavItem[];
  activeTheme: ThemeId;
  dynamicPalette: DynamicArtworkPalette | null;
  offlineStatus: OfflineStatusSnapshot;
  isCachingOffline: boolean;
  offlineProgress: OfflinePrepProgress | null;
  isOnline: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onLoadOffline: () => void;
  onSelectSection: (section: NavSection) => void;
  onTriggerImportAudio: () => void;
  onCloseMobile: () => void;
}

export const SidebarLibraryPane: React.FC<SidebarLibraryPaneProps> = ({
  scope,
  activeSection,
  browseItems,
  vaultItems,
  activeTheme,
  dynamicPalette,
  offlineStatus,
  isCachingOffline,
  offlineProgress,
  isOnline,
  onSelectTheme,
  onLoadOffline,
  onSelectSection,
  onTriggerImportAudio,
  onCloseMobile,
}) => {
  const activeThemeObj =
    ECHOVAULT_THEMES.find((t) => t.id === activeTheme) ?? ECHOVAULT_THEMES[0];

  const renderNavItem = (item: SidebarNavItem, trailing?: string | number) => {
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
          {trailing !== undefined && (
            <span className="relative z-10 shrink-0 font-mono-tabular text-xs text-ev-muted/85">
              {trailing}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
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

      <nav
        className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-3 pb-4"
        aria-label="Library navigation"
      >
        <div className="px-3 pt-1 pb-1.5 text-xs font-medium text-ev-muted/90">Browse</div>
        <ul className="space-y-0.5">
          {browseItems.map((item) => renderNavItem(item, item.count))}
        </ul>

        <div className="my-3.5 mx-3 border-t border-ev-border" aria-hidden="true" />

        <div className="px-3 pb-1.5 text-xs font-medium text-ev-muted/90">Vault</div>
        <ul className="space-y-0.5">
          {vaultItems.map((item) => renderNavItem(item, item.meta))}
        </ul>
      </nav>

      <div
        className={`shrink-0 space-y-2.5 border-t border-ev-border px-4 pt-3 ${
          scope === 'mobile' ? 'pb-safe-sm' : 'pb-3.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[11px] font-medium text-ev-muted">
            {activeTheme === 'dynamic' ? 'Song Artwork (Live)' : activeThemeObj.name}
          </span>
          <div className="flex shrink-0 items-center gap-1" role="radiogroup" aria-label="UI Theme">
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
  );
};
