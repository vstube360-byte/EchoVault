import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  ListMusic,
  MicVocal,
  Trash2,
  X,
} from 'lucide-react';
import { LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { ArtworkTile } from './ArtworkTile';
import { LyricsView } from './LyricsView';

interface QueuePanelProps {
  mode: 'queue' | 'lyrics';
  onChangeMode: (mode: 'queue' | 'lyrics') => void;
  queue: TrackRecord[];
  currentIndex: number;
  currentTrack: TrackRecord | null;
  currentLyric: LyricRecord | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying?: boolean;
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
  onClose?: () => void;
}

export const QueuePanel: React.FC<QueuePanelProps> = React.memo(({
  mode,
  onChangeMode,
  queue,
  currentIndex,
  currentTrack,
  currentLyric,
  audioRef,
  isPlaying = false,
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
  onClose,
}) => {
  return (
    <aside className="flex h-full w-full flex-col border-l border-ev-border bg-ev-sidebar lg:w-[320px] xl:w-[360px] shrink-0 transition-colors duration-200">
      {/* Segmented Header */}
      <div className="flex items-center justify-between gap-2 border-b border-ev-border px-4 py-3.5">
        <div className="flex flex-1 items-center rounded-xl bg-ev-hover p-1">
          <button
            type="button"
            onClick={() => onChangeMode('lyrics')}
            className={`relative flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'lyrics'
                ? 'text-ev-text'
                : 'text-ev-muted hover:text-ev-text'
            }`}
          >
            {mode === 'lyrics' && (
              <motion.span
                layoutId="inspector-mode-pill"
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="pointer-events-none absolute inset-0 rounded-lg bg-ev-elevated shadow-sm"
                aria-hidden="true"
              />
            )}
            <MicVocal className="relative z-10 h-3.5 w-3.5 text-ev-accent" />
            <span className="relative z-10">Lyrics</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('queue')}
            className={`relative flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'queue'
                ? 'text-ev-text'
                : 'text-ev-muted hover:text-ev-text'
            }`}
          >
            {mode === 'queue' && (
              <motion.span
                layoutId="inspector-mode-pill"
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                className="pointer-events-none absolute inset-0 rounded-lg bg-ev-elevated shadow-sm"
                aria-hidden="true"
              />
            )}
            <ListMusic className="relative z-10 h-3.5 w-3.5 text-ev-accent" />
            <span className="relative z-10">Queue ({queue.length})</span>
          </button>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
            aria-label="Close inspector panel"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-hidden p-4">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={mode}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="h-full"
          >
        {mode === 'lyrics' ? (
          currentTrack ? (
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
              compact
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center text-sm text-ev-muted">
              Select any track to view synchronized lyrics.
            </div>
          )
        ) : (
          <div className="flex h-full flex-col">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium text-ev-muted">Playing & Up Next</span>
              {queue.length > currentIndex + 1 && (
                <button
                  type="button"
                  onClick={onClearUpNext}
                  className="text-xs font-medium text-ev-muted hover:text-ev-accent"
                >
                  Clear Up Next
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-sm text-ev-muted">
                Queue is empty
              </div>
            ) : (
              <div className="ev-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
                {queue.map((item, idx) => {
                  const isActive = idx === currentIndex;
                  return (
                    <div
                      key={`${item.id}_${idx}`}
                      onClick={() => onJumpToQueueIndex(idx)}
                      className={`group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors ${
                        isActive
                          ? 'bg-ev-accent/12 border border-ev-accent/35'
                          : 'border border-transparent hover:bg-ev-hover'
                      }`}
                    >
                      <ArtworkTile
                        src={item.artworkUrl}
                        alt={item.title}
                        dominantColor={item.dominantColor}
                        iconSize="sm"
                        className="h-10 w-10 shrink-0 rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`truncate text-xs font-medium ${
                            isActive ? 'text-ev-accent' : 'text-ev-text'
                          }`}
                        >
                          {item.title}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-ev-muted">
                          {item.artist} · <span className="font-mono-tabular">{formatTime(item.duration)}</span>
                        </div>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => onMoveQueueItem(idx, idx - 1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                            aria-label="Move up in queue"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {idx < queue.length - 1 && (
                          <button
                            type="button"
                            onClick={() => onMoveQueueItem(idx, idx + 1)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                            aria-label="Move down in queue"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onRemoveQueueItem(idx)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-ev-muted hover:bg-red-500/15 hover:text-red-400"
                            aria-label="Remove from queue"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </div>
    </aside>
  );
});
