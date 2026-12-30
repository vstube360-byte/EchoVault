import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  GripVertical,
  ListMusic,
  X,
} from 'lucide-react';
import { TrackRecord } from '../../types/music';
import { formatTime } from '../../utils/audioMetadata';
import { ArtworkTile } from '../ArtworkTile';
import { formatTotalDuration } from './EchoVaultMark';

interface SidebarQueuePaneProps {
  queue: TrackRecord[];
  currentIndex: number;
  currentTrack: TrackRecord | null;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onJumpToQueueIndex: (index: number) => void;
  onMoveQueueItem: (fromIdx: number, toIdx: number) => void;
  onRemoveQueueItem: (index: number) => void;
  onClearUpNext: () => void;
}

export const SidebarQueuePane: React.FC<SidebarQueuePaneProps> = ({
  queue,
  currentIndex,
  currentTrack,
  isPlaying,
  onTogglePlay,
  onJumpToQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearUpNext,
}) => {
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [dragQueueIdx, setDragQueueIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  const { historyItems, upNextItems, upNextSeconds } = useMemo(() => {
    if (queue.length === 0 || currentIndex < 0) {
      return {
        historyItems: [] as Array<{ track: TrackRecord; idx: number }>,
        upNextItems: queue.map((track, idx) => ({ track, idx })),
        upNextSeconds: queue.reduce((sum, t) => sum + (t.duration || 0), 0),
      };
    }
    const history: Array<{ track: TrackRecord; idx: number }> = [];
    const upNext: Array<{ track: TrackRecord; idx: number }> = [];
    let seconds = 0;

    for (let i = 0; i < queue.length; i++) {
      if (i < currentIndex) {
        history.push({ track: queue[i], idx: i });
      } else if (i > currentIndex) {
        upNext.push({ track: queue[i], idx: i });
        seconds += queue[i].duration || 0;
      }
    }
    return { historyItems: history, upNextItems: upNext, upNextSeconds: seconds };
  }, [queue, currentIndex]);

  if (queue.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
          <ListMusic className="h-5 w-5 text-ev-accent" />
        </div>
        <p className="text-sm font-medium text-ev-text">Queue is empty</p>
      </div>
    );
  }

  return (
    <div className="ev-scroll min-h-0 flex-1 overflow-y-auto touch-pan-y px-4 py-3.5">
      {currentTrack && (
        <section aria-label="Now playing">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-medium text-ev-muted">Now Playing</span>
            <span className="font-mono-tabular text-[11px] text-ev-muted">
              {formatTime(currentTrack.duration)}
            </span>
          </div>
          <div
            onClick={onTogglePlay}
            className="flex cursor-pointer items-center gap-3 rounded-xl border border-ev-accent/30 bg-ev-accent/10 p-2.5 transition-colors hover:bg-ev-accent/14"
          >
            <ArtworkTile
              src={currentTrack.artworkUrl}
              alt={currentTrack.title}
              dominantColor={currentTrack.dominantColor}
              iconSize="sm"
              className="h-11 w-11 shrink-0 rounded-lg shadow-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  className={`ev-eq shrink-0 ${
                    isPlaying ? 'ev-eq--playing' : 'ev-eq--paused'
                  }`}
                  aria-hidden="true"
                >
                  <span className="ev-eq-bar" />
                  <span className="ev-eq-bar" />
                  <span className="ev-eq-bar" />
                </span>
                <span className="truncate text-xs font-semibold text-ev-accent">
                  {currentTrack.title}
                </span>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-ev-muted">
                {currentTrack.artist}
              </div>
            </div>
          </div>
        </section>
      )}

      <section aria-label="Up next" className={currentTrack ? 'mt-5' : ''}>
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="font-medium text-ev-text whitespace-nowrap">Up Next</span>
            {upNextItems.length > 0 && (
              <>
                <span className="text-ev-muted/60" aria-hidden="true">·</span>
                <span className="truncate font-mono-tabular text-[11px] text-ev-muted">
                  {upNextItems.length} · {formatTotalDuration(upNextSeconds)}
                </span>
              </>
            )}
          </div>
          {upNextItems.length > 0 && (
            <button
              type="button"
              onClick={onClearUpNext}
              className="min-h-[32px] shrink-0 cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        {upNextItems.length === 0 ? (
          <p className="rounded-xl border border-ev-border/70 bg-ev-surface/40 px-3.5 py-4 text-center text-xs text-ev-muted">
            End of queue — add songs from your library to keep listening.
          </p>
        ) : (
          <div className="space-y-1">
            {upNextItems.map(({ track: item, idx }, pos) => {
              const isDragging = dragQueueIdx === idx;
              const isDropTarget =
                dropTargetIdx === idx && dragQueueIdx !== null && dragQueueIdx !== idx;
              return (
              <div
                key={`${item.id}_${idx}`}
                draggable
                onDragStart={(e) => {
                  setDragQueueIdx(idx);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(idx));
                }}
                onDragOver={(e) => {
                  if (dragQueueIdx === null) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTargetIdx !== idx) setDropTargetIdx(idx);
                }}
                onDragLeave={() => {
                  if (dropTargetIdx === idx) setDropTargetIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragQueueIdx !== null && dragQueueIdx !== idx) {
                    onMoveQueueItem(dragQueueIdx, idx);
                  }
                  setDragQueueIdx(null);
                  setDropTargetIdx(null);
                }}
                onDragEnd={() => {
                  setDragQueueIdx(null);
                  setDropTargetIdx(null);
                }}
                onClick={() => onJumpToQueueIndex(idx)}
                className={`group flex min-h-[54px] cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-ev-hover ${
                  isDragging ? 'opacity-45' : ''
                } ${isDropTarget ? 'border-t-2 border-t-ev-accent' : ''}`}
              >
                <span
                  className="hidden cursor-grab text-ev-muted/55 transition-colors group-hover:text-ev-muted active:cursor-grabbing sm:flex"
                  title="Drag to reorder"
                  aria-hidden="true"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
                <ArtworkTile
                  src={item.artworkUrl}
                  alt={item.title}
                  dominantColor={item.dominantColor}
                  iconSize="sm"
                  className="h-10 w-10 shrink-0 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-ev-text">
                    {item.title}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ev-muted">
                    <span className="truncate">{item.artist}</span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 font-mono-tabular">
                      {formatTime(item.duration)}
                    </span>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {pos > 0 && (
                    <button
                      type="button"
                      onClick={() => onMoveQueueItem(idx, idx - 1)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-ev-elevated hover:text-ev-text"
                      aria-label={`Move ${item.title} up`}
                      title="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {idx < queue.length - 1 && (
                    <button
                      type="button"
                      onClick={() => onMoveQueueItem(idx, idx + 1)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-ev-elevated hover:text-ev-text"
                      aria-label={`Move ${item.title} down`}
                      title="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveQueueItem(idx)}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ev-muted/75 transition-colors hover:bg-red-500/15 hover:text-red-400"
                    aria-label={`Remove ${item.title} from queue`}
                    title="Remove"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </section>

      {historyItems.length > 0 && (
        <section aria-label="Previously played" className="mt-5 border-t border-ev-border pt-3">
          <button
            type="button"
            onClick={() => setHistoryExpanded((v) => !v)}
            className="flex min-h-[36px] w-full cursor-pointer items-center justify-between rounded-lg px-1.5 text-xs font-medium text-ev-muted transition-colors hover:text-ev-text"
            aria-expanded={historyExpanded}
          >
            <span className="flex items-center gap-1.5">
              {historyExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>Previously Played</span>
            </span>
            <span className="font-mono-tabular text-[11px]">{historyItems.length}</span>
          </button>

          {historyExpanded && (
            <div className="mt-1.5 space-y-1">
              {historyItems.map(({ track: item, idx }) => (
                <div
                  key={`${item.id}_hist_${idx}`}
                  onClick={() => onJumpToQueueIndex(idx)}
                  className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 opacity-75 transition-all hover:bg-ev-hover hover:opacity-100"
                >
                  <ArtworkTile
                    src={item.artworkUrl}
                    alt={item.title}
                    dominantColor={item.dominantColor}
                    iconSize="sm"
                    className="h-9 w-9 shrink-0 rounded-lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-ev-text">
                      {item.title}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-ev-muted">
                      {item.artist} ·{' '}
                      <span className="font-mono-tabular">{formatTime(item.duration)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
