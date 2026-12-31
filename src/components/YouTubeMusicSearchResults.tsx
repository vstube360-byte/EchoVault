import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, Music2, Pause, Play } from 'lucide-react';
import { TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';

export interface YouTubeMusicTrackResult {
  id: string;
  title: string;
  artists: string[];
  album: string;
  durationSec: number;
  plays: string | null;
  explicit: boolean;
  artworkUrl: string | null;
  thumbUrl: string | null;
  musicUrl: string;
}

interface YouTubeMusicSearchResponse {
  query: string;
  tracks: YouTubeMusicTrackResult[];
  error?: string;
}

interface YouTubeMusicSearchResultsProps {
  query: string;
  libraryTracks: TrackRecord[];
  isOnline: boolean;
  activeTrackId?: string | null;
  isPlaying?: boolean;
  onPlayTrack?: (track: YouTubeMusicTrackResult) => void;
  onStopTrack?: () => void;
}

function normalizeKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const YouTubeMusicSearchResults: React.FC<YouTubeMusicSearchResultsProps> = ({
  query,
  libraryTracks,
  isOnline,
  activeTrackId = null,
  isPlaying = false,
  onPlayTrack,
  onStopTrack,
}) => {
  const trimmed = query.trim();
  const [results, setResults] = useState<YouTubeMusicTrackResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const libraryIndex = useMemo(() => {
    const keys = new Set<string>();
    for (const t of libraryTracks) {
      keys.add(`${normalizeKey(t.title)}::${normalizeKey(t.artist)}`);
      keys.add(normalizeKey(t.title));
    }
    return keys;
  }, [libraryTracks]);

  const isInLibrary = useCallback(
    (item: YouTubeMusicTrackResult) => {
      const titleKey = normalizeKey(item.title);
      if (!titleKey) return false;
      for (const artist of item.artists) {
        if (libraryIndex.has(`${titleKey}::${normalizeKey(artist)}`)) return true;
      }
      return libraryIndex.has(`${titleKey}::${normalizeKey(item.artists.join(' '))}`);
    },
    [libraryIndex]
  );

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;

    if (trimmed.length < 2 || !isOnline) {
      reqSeqRef.current++;
      setResults([]);
      setErrorMsg(null);
      setIsLoading(false);
      setLastSearchedQuery('');
      return;
    }

    const timer = window.setTimeout(async () => {
      const seq = ++reqSeqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      setIsLoading(true);
      setErrorMsg(null);

      try {
        const res = await fetch('/api/music/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: trimmed, limit: 12 }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as YouTubeMusicSearchResponse | null;
        if (seq !== reqSeqRef.current) return;

        setLastSearchedQuery(trimmed);
        if (!res.ok) {
          setResults([]);
          setErrorMsg(data?.error || 'Could not search YouTube Music right now.');
          return;
        }

        setResults(Array.isArray(data?.tracks) ? data!.tracks : []);
        setErrorMsg(null);
      } catch (err) {
        if (controller.signal.aborted || seq !== reqSeqRef.current) return;
        setLastSearchedQuery(trimmed);
        setResults([]);
        setErrorMsg(err instanceof Error ? 'Network error while searching YouTube Music.' : 'Network error.');
      } finally {
        if (seq === reqSeqRef.current) {
          setIsLoading(false);
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [trimmed, isOnline]);

  if (trimmed.length < 2 || !isOnline) return null;

  return (
    <section
      aria-label="YouTube Music search results"
      className="mt-8 border-t border-ev-border pt-6"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-bold tracking-tight text-ev-text">
            YouTube Music
          </h3>
          <p className="mt-0.5 text-xs text-ev-muted">
            {isLoading
              ? `Searching YouTube Music for "${trimmed}"...`
              : errorMsg
                ? 'Free YouTube Music catalog search'
                : `${results.length} ${results.length === 1 ? 'result' : 'results'} for "${lastSearchedQuery || trimmed}"`}
          </p>
        </div>
        {isLoading && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />}
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-ev-border bg-ev-surface/70 px-4 py-3 text-xs text-ev-muted">
          {errorMsg}
        </div>
      ) : isLoading && results.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="h-16 animate-pulse rounded-xl bg-ev-surface" />
          ))}
        </div>
      ) : results.length === 0 && lastSearchedQuery ? (
        <div className="rounded-xl border border-ev-border bg-ev-surface/50 px-4 py-4 text-center text-xs text-ev-muted">
          No matching songs found on YouTube Music for &ldquo;{lastSearchedQuery}&rdquo;.
        </div>
      ) : (
        <ul className="space-y-1.5">
          {results.map((item) => {
            const owned = isInLibrary(item);
            const isActive = activeTrackId === item.id;
            const isThisPlaying = isActive && isPlaying;
            return (
              <li
                key={item.id}
                className={`flex items-center gap-3 rounded-xl border p-2.5 transition-colors ${
                  isActive
                    ? 'border-ev-accent/50 bg-ev-accent/10'
                    : 'border-transparent bg-ev-surface/65 hover:border-ev-border hover:bg-ev-hover/70'
                }`}
              >
                {item.thumbUrl ? (
                  <img
                    src={item.thumbUrl}
                    alt={item.album || item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="h-12 w-12 shrink-0 rounded-lg object-cover shadow-sm"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-ev-elevated text-ev-muted">
                    <Music2 className="h-5 w-5" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-ev-text">
                      {item.title}
                    </span>
                    {item.explicit && (
                      <span
                        title="Explicit"
                        className="shrink-0 rounded bg-ev-hover px-1 py-0.5 text-[9.5px] font-bold leading-none text-ev-muted"
                      >
                        E
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ev-muted">
                    {item.artists.join(', ')}
                    {item.album ? ` · ${item.album}` : ''}
                    {item.plays ? ` · ${item.plays}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  {owned && (
                    <span
                      title="Already in your offline library"
                      className="hidden items-center gap-1 text-[11px] font-medium text-ev-accent sm:flex"
                    >
                      <Check className="h-3.5 w-3.5" />
                      In Library
                    </span>
                  )}
                  {item.durationSec > 0 && (
                    <span className="font-mono-tabular hidden text-xs text-ev-muted sm:inline">
                      {formatTime(item.durationSec)}
                    </span>
                  )}
                  {onPlayTrack && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isThisPlaying && onStopTrack) {
                          onStopTrack();
                        } else {
                          onPlayTrack(item);
                        }
                      }}
                      className={`flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                        isActive
                          ? 'bg-ev-accent text-ev-accent-fg shadow-sm hover:opacity-90'
                          : 'bg-ev-elevated text-ev-text hover:bg-ev-accent hover:text-ev-accent-fg'
                      }`}
                      aria-label={isThisPlaying ? `Pause ${item.title}` : `Play ${item.title}`}
                    >
                      {isThisPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5 fill-current" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Play</span>
                        </>
                      )}
                    </button>
                  )}
                  <a
                    href={item.musicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[34px] items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-2.5 text-xs font-medium text-ev-text transition-colors hover:border-ev-accent/50 hover:text-ev-accent"
                    aria-label={`Open ${item.title} on YouTube Music`}
                    title="Open in YouTube Music"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Open</span>
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
