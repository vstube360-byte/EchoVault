import React from 'react';
import {
  Menu,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Settings,
  WifiOff,
  X,
} from 'lucide-react';

interface AppHeaderProps {
  searchQuery: string;
  isOnline: boolean;
  rightSidebarOpen: boolean;
  onChangeSearch: (value: string) => void;
  onOpenMobileMenu: () => void;
  onToggleRightSidebar: () => void;
  onOpenSettings: () => void;
}

export function AppHeader({
  searchQuery,
  isOnline,
  rightSidebarOpen,
  onChangeSearch,
  onOpenMobileMenu,
  onToggleRightSidebar,
  onOpenSettings,
}: AppHeaderProps) {
  return (
    <header className="pt-safe relative z-30 flex shrink-0 items-center justify-between gap-4 border-b border-ev-border bg-ev-bg/98 px-5 pb-3.5 sm:px-8">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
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
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="Search library & YouTube Music..."
            aria-label="Search library and YouTube Music"
            className="min-h-[42px] w-full rounded-xl border border-ev-border bg-ev-surface pl-10 pr-9 text-sm text-ev-text placeholder:text-ev-muted/70 focus:border-ev-accent focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-ev-muted hover:text-ev-text"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {!isOnline && (
          <div className="hidden items-center gap-1.5 text-xs font-medium text-ev-accent sm:flex">
            <WifiOff className="h-3.5 w-3.5" />
            <span>Offline</span>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleRightSidebar}
          aria-label={rightSidebarOpen ? 'Hide Now Playing & Queue sidebar' : 'Show Now Playing & Queue sidebar'}
          aria-pressed={rightSidebarOpen}
          title={rightSidebarOpen ? 'Hide Now Playing & Queue' : 'Show Now Playing & Queue'}
          className={`flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-xl border transition-colors ${
            rightSidebarOpen
              ? 'border-ev-accent/40 bg-ev-accent/12 text-ev-accent'
              : 'border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover'
          }`}
        >
          {rightSidebarOpen ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <PanelRightOpen className="h-4 w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open Settings"
          title="Settings — lyrics sources, imports, sync queues & offline mode"
          className="flex min-h-[42px] items-center gap-2 rounded-xl border border-ev-border bg-ev-surface px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap shrink-0"
        >
          <Settings className="h-4 w-4 text-ev-accent" />
          <span className="hidden sm:inline">Settings</span>
        </button>
      </div>
    </header>
  );
}
