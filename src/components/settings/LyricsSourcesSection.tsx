import React, { useState } from 'react';
import { Check, Globe, Trash2 } from 'lucide-react';
import { LyricsSourceId } from '../../types/music';
import { LYRICS_SOURCES } from '../../utils/onlineLyrics';
import { ToggleRow } from './ToggleRow';

interface LyricsSourcesSectionProps {
  defaultLyricsSource: LyricsSourceId;
  lyricsAutoFallback: boolean;
  preferWordLyrics: boolean;
  storedLyricsCount: number;
  onSelectDefaultLyricsSource: (sourceId: LyricsSourceId) => void;
  onToggleLyricsAutoFallback: (enabled: boolean) => void;
  onTogglePreferWordLyrics: (enabled: boolean) => void;
  onDeleteAllLyrics: () => void;
}

export const LyricsSourcesSection: React.FC<LyricsSourcesSectionProps> = ({
  defaultLyricsSource,
  lyricsAutoFallback,
  preferWordLyrics,
  storedLyricsCount,
  onSelectDefaultLyricsSource,
  onToggleLyricsAutoFallback,
  onTogglePreferWordLyrics,
  onDeleteAllLyrics,
}) => {
  const [confirmDeleteAllLyrics, setConfirmDeleteAllLyrics] = useState(false);

  return (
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
                  <span aria-hidden="true" className="text-ev-muted/60">·</span>
                  <span className="text-xs font-normal text-ev-muted">
                    {src.supportsSync ? 'Synced & plain' : 'Plain text'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">{src.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {isDefault && <span className="text-xs font-medium text-ev-accent">Default</span>}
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

      <div className="mt-3 space-y-3">
        <ToggleRow
          title="Auto-try other sources if default has no match"
          description="Automatically falls back through remaining sources and saves whichever source succeeds as default."
          checked={lyricsAutoFallback}
          srLabel="Toggle automatic lyrics source fallback"
          onToggle={() => onToggleLyricsAutoFallback(!lyricsAutoFallback)}
        />

        <ToggleRow
          title="Prefer word-by-word synced lyrics"
          description="Prioritizes per-word karaoke timestamps (NetEase YRC & Enhanced LRC) over standard line-synced lyrics."
          checked={preferWordLyrics}
          srLabel="Toggle word-by-word lyrics preference"
          onToggle={() => onTogglePreferWordLyrics(!preferWordLyrics)}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/20 bg-red-500/[0.05] px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-ev-text">Delete all stored lyrics</div>
          <p className="mt-0.5 text-xs text-ev-muted">
            Remove saved lyrics from all songs ({storedLyricsCount} stored). Useful before re-syncing from a new source or clearing text.
          </p>
        </div>
        {!confirmDeleteAllLyrics ? (
          <button
            type="button"
            disabled={storedLyricsCount === 0}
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
  );
};
