import React from 'react';
import { Check, Palette, Sparkles } from 'lucide-react';
import { DynamicArtworkPalette, ECHOVAULT_THEMES, ThemeId } from '../../utils/themes';
import { ToggleRow } from './ToggleRow';

interface AppearanceSectionProps {
  activeTheme: ThemeId;
  dynamicPalette: DynamicArtworkPalette | null;
  combineCircleAndLyrics: boolean;
  showLyricsInMediaPlayer: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onToggleCombineCircleAndLyrics: () => void;
  onToggleShowLyricsInMediaPlayer: (enabled: boolean) => void;
}

export const AppearanceSection: React.FC<AppearanceSectionProps> = ({
  activeTheme,
  dynamicPalette,
  combineCircleAndLyrics,
  showLyricsInMediaPlayer,
  onSelectTheme,
  onToggleCombineCircleAndLyrics,
  onToggleShowLyricsInMediaPlayer,
}) => (
  <section aria-labelledby="settings-theme-heading" className="space-y-4">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h3 id="settings-theme-heading" className="font-display text-base font-semibold text-ev-text">
          Appearance &amp; Lyrics Stage
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-ev-muted">
          Theme the entire app dynamically from the currently playing song&apos;s cover art, or lock a manual preset.
        </p>
      </div>
      <Palette className="mt-0.5 h-4 w-4 shrink-0 text-ev-accent" aria-hidden="true" />
    </div>

    <div className="space-y-2.5" role="radiogroup" aria-label="Theme selection">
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
            <div className="text-sm font-semibold text-ev-text">Song Artwork (Auto)</div>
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

    <div className="space-y-3">
      <ToggleRow
        title="Combine Music Circle & Lyrics"
        description="Show Music Circle alongside lyrics."
        checked={combineCircleAndLyrics}
        srLabel="Toggle combined Music Circle and Lyrics"
        onToggle={onToggleCombineCircleAndLyrics}
      />

      <ToggleRow
        title="Lock Screen live lyrics"
        description="Show lyrics instead of full-bleed cover art on iPad Lock Screen."
        checked={showLyricsInMediaPlayer}
        srLabel="Toggle live lyrics in iPad Control Center and Notification Center"
        onToggle={() => onToggleShowLyricsInMediaPlayer(!showLyricsInMediaPlayer)}
      />
    </div>
  </section>
);
