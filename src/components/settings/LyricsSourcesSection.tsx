import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Globe, Search, Trash2 } from 'lucide-react';
import { LyricsSourceId, TrackRecord } from '../../types/music';
import { LYRICS_SOURCES } from '../../utils/onlineLyrics';
import { ToggleRow } from './ToggleRow';

interface LyricsSourcesSectionProps {
  defaultLyricsSource: LyricsSourceId;
  lyricsAutoFallback: boolean;
  preferWordLyrics: boolean;
  storedLyricsCount: number;
  libraryTracks: TrackRecord[];
  currentTrackId?: string | null;
  skippedLyricsSyncIds: string[];
  onSelectDefaultLyricsSource: (sourceId: LyricsSourceId) => void;
  onToggleLyricsAutoFallback: (enabled: boolean) => void;
  onTogglePreferWordLyrics: (enabled: boolean) => void;
  onToggleSkipLyricsSync: (trackId: string) => void;
  onDeleteAllLyrics: () => void;
}

export const LyricsSourcesSection: React.FC<LyricsSourcesSectionProps> = ({
  defaultLyricsSource,
  lyricsAutoFallback,
  preferWordLyrics,
  storedLyricsCount,
  libraryTracks,
  currentTrackId = null,
  skippedLyricsSyncIds,
  onSelectDefaultLyricsSource,
  onToggleLyricsAutoFallback,
  onTogglePreferWordLyrics,
  onToggleSkipLyricsSync,
  onDeleteAllLyrics,
}) => {
  const [confirmDeleteAllLyrics, setConfirmDeleteAllLyrics] = useState(false);
  const [skipListOpen, setSkipListOpen] = useState(false);
  const [skipSearch, setSkipSearch] = useState('');

  const skippedSet = useMemo(() => new Set(skippedLyricsSyncIds), [skippedLyricsSyncIds]);
  const filteredSkipTracks = useMemo(() => {
    const q = skipSearch.trim().toLowerCase();
    const list = q
      ? libraryTracks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            (t.artist || '').toLowerCase().includes(q)
        )
      : libraryTracks;
    return [...list].sort((a, b) => {
      const aCur = a.id === currentTrackId ? 0 : 1;
      const bCur = b.id === currentTrackId ? 0 : 1;
      if (aCur !== bCur) return aCur - bCur;
      const aSkip = skippedSet.has(a.id) ? 0 : 1;
      const bSkip = skippedSet.has(b.id) ? 0 : 1;
      if (aSkip !== bSkip) return aSkip - bSkip;
      return a.title.localeCompare(b.title);
    });
  }, [libraryTracks, skipSearch, currentTrackId, skippedSet]);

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
            Pick your default catalog. Fallback tries the other catalogs if no match is found.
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

        {libraryTracks.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-ev-border bg-ev-bg/50">
            <button
              type="button"
              onClick={() => setSkipListOpen((v) => !v)}
              aria-expanded={skipListOpen}
              className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-ev-hover"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium text-ev-text">
                  <span>Skip sync for songs</span>
                  {skippedLyricsSyncIds.length > 0 && (
                    <span className="font-mono-tabular text-xs font-medium text-ev-accent">
                      ({skippedLyricsSyncIds.length})
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ev-muted">
                  Exclude specific songs from automatic online lyrics syncing.
                </p>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-ev-muted transition-transform ${
                  skipListOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {skipListOpen && (
              <div className="border-t border-ev-border px-3 pb-3 pt-2.5 space-y-2">
                {libraryTracks.length > 5 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ev-muted" />
                    <input
                      type="text"
                      value={skipSearch}
                      onChange={(e) => setSkipSearch(e.target.value)}
                      placeholder="Filter songs..."
                      className="h-9 w-full rounded-lg border border-ev-border bg-ev-surface pl-8 pr-3 text-xs text-ev-text placeholder:text-ev-muted focus:border-ev-accent focus:outline-none"
                    />
                  </div>
                )}

                <div className="ev-scroll max-h-56 divide-y divide-ev-border/60 overflow-y-auto rounded-lg border border-ev-border/60 bg-ev-surface/50">
                  {filteredSkipTracks.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-ev-muted">
                      No matching songs.
                    </p>
                  ) : (
                    filteredSkipTracks.map((track) => {
                      const isSkipped = skippedSet.has(track.id);
                      const isCurrent = track.id === currentTrackId;
                      return (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => onToggleSkipLyricsSync(track.id)}
                          className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-ev-hover"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 truncate text-xs font-medium text-ev-text">
                              <span className="truncate">{track.title}</span>
                              {isCurrent && (
                                <span className="shrink-0 text-[10px] font-medium text-ev-accent">
                                  Now playing
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-ev-muted">
                              {track.artist || 'Unknown Artist'}
                            </div>
                          </div>
                          <span
                            className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                              isSkipped ? 'bg-ev-accent' : 'bg-ev-hover border border-ev-border'
                            }`}
                            aria-hidden="true"
                          >
                            <span
                              className={`h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                isSkipped ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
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
