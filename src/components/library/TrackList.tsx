import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Download,
  FileText,
  Globe,
  Layers,
  ListMusic,
  ListPlus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { downloadLyricsFile } from '../../utils/lyricsParser';
import { ArtworkTile } from '../ArtworkTile';
import { TrackMenuState } from './libraryTypes';

interface TrackListProps {
  list: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  currentTrackId: string | null;
  isPlaying: boolean;
  resetKey: string;
  emptyHeading?: string;
  emptySub?: string;
  onPlayTrack: (track: TrackRecord, contextQueue: TrackRecord[]) => void;
  onAddToQueue: (track: TrackRecord, playNext?: boolean) => void;
  onAddToPlaylist?: (track: TrackRecord) => void;
  onRenameTrack: (track: TrackRecord) => void;
  onAutoRenameTrack?: (track: TrackRecord) => void;
  onDownloadTrack: (track: TrackRecord) => void;
  onDeleteTrack: (trackId: string) => void;
  onAttachLyrics: (track: TrackRecord) => void;
  onFetchOnlineLyricsForTrack: (track: TrackRecord) => void;
  onBrowseLyricVersions: (track: TrackRecord) => void;
  onOpenSyncEditorForTrack: (track: TrackRecord) => void;
  onTriggerImportAudio: () => void;
}

export const TrackList: React.FC<TrackListProps> = React.memo(({
  list,
  lyricsMap,
  currentTrackId,
  isPlaying,
  resetKey,
  emptyHeading,
  emptySub,
  onPlayTrack,
  onAddToQueue,
  onAddToPlaylist,
  onRenameTrack,
  onAutoRenameTrack,
  onDownloadTrack,
  onDeleteTrack,
  onAttachLyrics,
  onFetchOnlineLyricsForTrack,
  onBrowseLyricVersions,
  onOpenSyncEditorForTrack,
  onTriggerImportAudio,
}) => {
  const [openMenu, setOpenMenu] = useState<TrackMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOpenMenu(null);
  }, [resetKey]);

  useEffect(() => {
    if (!openMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    const onResize = () => setOpenMenu(null);
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpenMenu(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [openMenu]);

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-ev-border bg-ev-surface px-6 py-16 text-center">
        <h3 className="font-display text-xl font-semibold text-ev-text">
          {emptyHeading || 'No tracks found'}
        </h3>
        <p className="mt-2 max-w-md text-sm text-ev-muted">
          {emptySub || 'Import audio files to get started.'}
        </p>
        <button
          type="button"
          onClick={onTriggerImportAudio}
          className="mt-6 flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-5 py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
        >
          <Upload className="h-4 w-4" />
          Import Local Audio
        </button>
      </div>
    );
  }

  return (
    <div className="divide-y divide-ev-border rounded-2xl border border-ev-border bg-ev-surface transition-colors duration-200">
      {list.map((track, idx) => {
        const isCurrent = track.id === currentTrackId;
        const lyric = lyricsMap[track.id];
        const menuOpen = openMenu?.track.id === track.id;

        return (
          <div
            key={track.id}
            onClick={() => onPlayTrack(track, list)}
            className={`ev-track-row group relative flex min-h-[68px] cursor-pointer items-center gap-3.5 px-4 py-2.5 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
              isCurrent ? 'bg-ev-accent/12' : 'hover:bg-ev-hover'
            }`}
          >
            <div className="hidden w-7 shrink-0 items-center justify-center sm:flex">
              {isCurrent ? (
                <>
                  <span
                    className={`ev-eq group-hover:hidden ${isPlaying ? 'ev-eq--playing' : 'ev-eq--paused'}`}
                    aria-label={isPlaying ? 'Playing' : 'Paused'}
                  >
                    <span className="ev-eq-bar" />
                    <span className="ev-eq-bar" />
                    <span className="ev-eq-bar" />
                  </span>
                  {isPlaying ? (
                    <Pause className="hidden h-4 w-4 text-ev-accent fill-current group-hover:block" aria-label="Pause" />
                  ) : (
                    <Play className="hidden h-4 w-4 text-ev-accent fill-current ml-0.5 group-hover:block" aria-label="Play" />
                  )}
                </>
              ) : (
                <>
                  <span className="font-mono-tabular text-xs text-ev-muted group-hover:hidden">
                    {(idx + 1).toString().padStart(2, '0')}
                  </span>
                  <Play className="hidden h-4 w-4 text-ev-text fill-current group-hover:block" />
                </>
              )}
            </div>

            <div
              className={`relative h-12 w-12 shrink-0 rounded-xl ${
                isCurrent ? 'ring-2 ring-ev-accent/80 ring-offset-1 ring-offset-ev-surface' : ''
              }`}
            >
              <ArtworkTile
                src={track.artworkUrl}
                alt={`${track.album} cover art`}
                dominantColor={track.dominantColor}
                iconSize="sm"
                className="h-12 w-12 rounded-xl shadow-sm"
              />
              {isCurrent && (
                <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 sm:hidden">
                  {isPlaying ? (
                    <Pause className="h-4 w-4 text-ev-accent fill-current" />
                  ) : (
                    <Play className="h-4 w-4 text-ev-accent fill-current ml-0.5" />
                  )}
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  className={`truncate text-[15px] font-medium ${
                    isCurrent ? 'text-ev-accent' : 'text-ev-text'
                  }`}
                >
                  {track.title}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ev-muted">
                {isCurrent && (
                  <>
                    <span className="font-medium text-ev-accent">
                      {isPlaying ? 'Playing' : 'Paused'}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="truncate max-w-[180px]">{track.artist}</span>
                <span aria-hidden="true">·</span>
                <span className="hidden truncate max-w-[180px] sm:inline">{track.album}</span>
                <span className="hidden sm:inline" aria-hidden="true">·</span>
                <span>{track.format}</span>
                {lyric && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-ev-accent">
                      {lyric.syncMode === 'word'
                        ? 'Word lyrics'
                        : lyric.syncMode === 'line'
                          ? 'Synced lyrics'
                          : 'Lyrics'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div
              className="flex shrink-0 items-center gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono-tabular mr-2 hidden text-xs text-ev-muted md:inline">
                {formatTime(track.duration)}
              </span>

              <motion.button
                type="button"
                whileTap={{ scale: 0.86 }}
                onClick={() => onDownloadTrack(track)}
                className="hidden h-11 w-11 items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent sm:flex"
                aria-label={`Download ${track.title}`}
                title={`Download song (.${track.format.toLowerCase()})`}
              >
                <Download className="h-4 w-4" />
              </motion.button>

              <button
                type="button"
                onClick={(e) => {
                  if (menuOpen) {
                    setOpenMenu(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const menuWidth = 246;
                  const estimatedHeight = 380;
                  const spaceBelow = window.innerHeight - rect.bottom - 90;
                  const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
                  const left = Math.max(
                    12,
                    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12)
                  );
                  const top = openUp
                    ? Math.max(12, rect.top - 8)
                    : Math.min(window.innerHeight - 12, rect.bottom + 6);
                  setOpenMenu({ track, top, left, openUp });
                }}
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                  menuOpen
                    ? 'bg-ev-hover text-ev-text'
                    : 'text-ev-muted hover:bg-ev-hover hover:text-ev-text'
                }`}
                aria-label="Track options"
                aria-expanded={menuOpen}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </div>
          </div>
        );
      })}

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {openMenu && (
              <React.Fragment key={openMenu.track.id}>
                <div
                  className="fixed inset-0 z-[90]"
                  onClick={() => setOpenMenu(null)}
                  aria-hidden="true"
                />
                <motion.div
                  ref={menuRef}
                  role="menu"
                  initial={{
                    opacity: 0,
                    scale: 0.94,
                    y: openMenu.openUp ? 'calc(-100% + 6px)' : -6,
                  }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    y: openMenu.openUp ? '-100%' : 0,
                  }}
                  exit={{
                    opacity: 0,
                    scale: 0.95,
                    y: openMenu.openUp ? 'calc(-100% + 4px)' : -4,
                  }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  style={{
                    top: openMenu.top,
                    left: openMenu.left,
                    transformOrigin: openMenu.openUp ? 'bottom right' : 'top right',
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="ev-scroll fixed z-[100] max-h-[68vh] w-[246px] overflow-y-auto rounded-xl border border-ev-border bg-ev-elevated p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onAddToQueue(openMenu.track, true);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <ListPlus className="h-4 w-4 text-ev-accent" />
                    Play Next
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onAddToQueue(openMenu.track, false);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Plus className="h-4 w-4 text-ev-muted" />
                    Add to Queue
                  </button>
                  {onAddToPlaylist && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onAddToPlaylist(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <ListMusic className="h-4 w-4 text-ev-accent" />
                      Add to Playlist
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRenameTrack(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Pencil className="h-4 w-4 text-ev-accent" />
                    Rename Song
                  </button>
                  {onAutoRenameTrack && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onAutoRenameTrack(openMenu.track);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Wand2 className="h-4 w-4 text-ev-accent" />
                      Auto Rename Song
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onDownloadTrack(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Download className="h-4 w-4 text-ev-accent" />
                    Download Song (.{openMenu.track.format.toUpperCase()})
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onAttachLyrics(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <FileText className="h-4 w-4 text-ev-muted" />
                    Import Lyrics (.lrc / .ttml / .yaml / .txt)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onFetchOnlineLyricsForTrack(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Globe className="h-4 w-4 text-ev-accent" />
                    Fetch Online Lyrics
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onBrowseLyricVersions(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Layers className="h-4 w-4 text-ev-accent" />
                    Lyric Versions
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenSyncEditorForTrack(openMenu.track);
                      setOpenMenu(null);
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <FileText className="h-4 w-4 text-ev-accent" />
                    Sync Lyrics Studio
                  </button>

                  {lyricsMap[openMenu.track.id] && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        downloadLyricsFile(lyricsMap[openMenu.track.id], openMenu.track, 'lrc');
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-ev-text hover:bg-ev-hover"
                    >
                      <Download className="h-4 w-4 text-ev-accent" />
                      Download Lyrics (.LRC)
                    </button>
                  )}

                  <div className="my-1 border-t border-ev-border pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onDeleteTrack(openMenu.track.id);
                        setOpenMenu(null);
                      }}
                      className="flex min-h-[40px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-400 hover:bg-red-500/15"
                    >
                      <Trash2 className="h-4 w-4" />
                      Move to Recycle Bin
                    </button>
                  </div>
                </motion.div>
              </React.Fragment>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
});
