import React from 'react';
import { ListMusic, MicVocal, PanelLeftOpen, Upload } from 'lucide-react';
import { NavSection } from '../../types/music';
import { SidebarTab } from './EchoVaultMark';

export interface SidebarNavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
  meta?: string;
}

interface SidebarCollapsedRailProps {
  activeTab: SidebarTab;
  activeSection: NavSection;
  queueLength: number;
  navItems: SidebarNavItem[];
  onExpandDesktop: () => void;
  onChangeTab: (tab: SidebarTab) => void;
  onSelectSection: (section: NavSection) => void;
  onTriggerImportAudio: () => void;
}

export const SidebarCollapsedRail: React.FC<SidebarCollapsedRailProps> = ({
  activeTab,
  activeSection,
  queueLength,
  navItems,
  onExpandDesktop,
  onChangeTab,
  onSelectSection,
  onTriggerImportAudio,
}) => (
  <aside
    aria-label="Collapsed navigation rail"
    className="hidden h-full min-h-0 w-[68px] shrink-0 flex-col items-center border-r border-ev-border bg-ev-sidebar select-none transition-colors duration-200 lg:flex"
  >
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
        title={`Open Queue${queueLength > 0 ? ` (${queueLength})` : ''}`}
      >
        <ListMusic className="h-4 w-4" />
      </button>
    </div>

    <nav
      className="ev-scroll flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-3 px-2.5 w-full"
      aria-label="Quick library sections"
    >
      {navItems.map((item) => {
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
