import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  Timer,
  Wand2,
  X,
} from 'lucide-react';
import { LyricLine, LyricRecord, TrackRecord } from '../types/music';
import { downloadLyricsFile, LyricDownloadFormat } from '../utils/lyricsParser';
import { formatTime } from '../utils/audioMetadata';

interface LyricsSyncModalProps {
  isOpen: boolean;
  track: TrackRecord;
  existingLyric: LyricRecord | null;
  currentTime: number;
  isPlaying: boolean;
  isAiSyncing: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSaveLyrics: (lyric: LyricRecord) => void;
  onAiAutoSync: (track: TrackRecord, rawLyricsText?: string) => Promise<void>;
  onClose: () => void;
}

interface EditableLine {
  id: string;
  text: string;
  startTime: number | null;
}

export const LyricsSyncModal: React.FC<LyricsSyncModalProps> = ({
  isOpen,
  track,
  existingLyric,
  currentTime,
  isPlaying,
  isAiSyncing,
  onTogglePlay,
  onSeek,
  onSaveLyrics,
  onAiAutoSync,
  onClose,
}) => {
  const [mode, setMode] = useState<'edit' | 'tap'>('tap');
  const [rawText, setRawText] = useState('');
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [cursorIndex, setCursorIndex] = useState(0);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!isOpen) return;
    if (existingLyric && existingLyric.lines.length > 0) {
      const mapped = existingLyric.lines.map((l, i) => ({
        id: l.id || `sync_${i}`,
        text: l.text,
        startTime: l.startTime >= 0 ? l.startTime : null,
      }));
      setLines(mapped);
      setRawText(mapped.map((m) => m.text).join('\n'));
      const firstUntimed = mapped.findIndex((m) => m.startTime === null);
      setCursorIndex(firstUntimed >= 0 ? firstUntimed : 0);
      setMode('tap');
    } else {
      setLines([]);
      setRawText('');
      setCursorIndex(0);
      setMode('edit');
    }
  }, [isOpen, existingLyric, track.id]);

  // Keyboard shortcuts while modal is open: Space play/pause, Arrows seek, Enter/T stamp in tap mode
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        onSeek(Math.max(0, currentTime - 2));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        onSeek(Math.min(track.duration || currentTime + 2, currentTime + 2));
      } else if (mode === 'tap' && (e.code === 'KeyT' || e.code === 'Enter')) {
        e.preventDefault();
        handleStampCurrentLine();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Auto-scroll the active line into view as timestamps are stamped
  useEffect(() => {
    if (!isOpen || mode !== 'tap') return;
    const container = listContainerRef.current;
    const activeRow = lineRefs.current[cursorIndex];
    if (!container || !activeRow) return;

    const containerRect = container.getBoundingClientRect();
    const rowRect = activeRow.getBoundingClientRect();
    const rowCenter =
      rowRect.top - containerRect.top + container.scrollTop + rowRect.height / 2;
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetScrollTop = Math.max(
      0,
      Math.min(maxScroll, rowCenter - container.clientHeight * 0.42)
    );

    container.scrollTo({
      top: targetScrollTop,
      behavior: 'smooth',
    });
  }, [isOpen, mode, cursorIndex, lines.length]);

  if (!isOpen) return null;

  const applyRawTextToLines = () => {
    const split = rawText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const next: EditableLine[] = split.map((text, idx) => ({
      id: `sync_${idx}`,
      text,
      startTime: lines[idx]?.text === text ? lines[idx].startTime : null,
    }));
    setLines(next);
    setCursorIndex(0);
    setMode('tap');
  };

  const handleStampCurrentLine = () => {
    if (lines.length === 0 || cursorIndex >= lines.length) return;
    const stamped = Math.max(0, Number(currentTime.toFixed(2)));
    setLines((prev) =>
      prev.map((item, idx) => (idx === cursorIndex ? { ...item, startTime: stamped } : item))
    );
    setCursorIndex((prev) => Math.min(lines.length - 1, prev + 1));
  };

  const handleNudgeLine = (idx: number, deltaSec: number) => {
    setLines((prev) =>
      prev.map((item, i) =>
        i === idx && item.startTime !== null
          ? { ...item, startTime: Math.max(0, Number((item.startTime + deltaSec).toFixed(2))) }
          : item
      )
    );
  };

  const handleClearTimes = () => {
    setLines((prev) => prev.map((item) => ({ ...item, startTime: null })));
    setCursorIndex(0);
  };

  const buildLyricRecord = (): LyricRecord => {
    const timedCount = lines.filter((l) => l.startTime !== null).length;
    const builtLines: LyricLine[] = lines.map((item, idx) => {
      const start = item.startTime ?? -1;
      const nextTimed = lines.slice(idx + 1).find((n) => n.startTime !== null);
      const end =
        start >= 0
          ? nextTimed && nextTimed.startTime !== null
            ? Math.max(start + 0.3, nextTimed.startTime)
            : Math.max(track.duration, start + 3.5)
          : -1;
      return {
        id: `manual_${idx}`,
        startTime: start,
        endTime: end,
        text: item.text,
      };
    });

    if (timedCount > 0) {
      builtLines.sort((a, b) => {
        if (a.startTime < 0 && b.startTime < 0) return 0;
        if (a.startTime < 0) return 1;
        if (b.startTime < 0) return -1;
        return a.startTime - b.startTime;
      });
    }

    const serialized = JSON.stringify(builtLines);
    return {
      trackId: track.id,
      format: 'synced',
      syncMode: timedCount > 0 ? 'line' : 'plain',
      offsetMs: 0,
      fileName: `${track.title}.lrc`,
      rawSize: new Blob([serialized]).size,
      updatedAt: Date.now(),
      lines: builtLines,
      metadata: {
        title: track.title,
        artist: track.artist,
        album: track.album,
      },
    };
  };

  const handleSave = () => {
    const rec = buildLyricRecord();
    onSaveLyrics(rec);
    onClose();
  };

  const handleDownload = (format: LyricDownloadFormat) => {
    const rec = existingLyric && existingLyric.syncMode === 'word' && mode === 'tap'
      ? existingLyric
      : buildLyricRecord();
    downloadLyricsFile(rec, track, format);
  };

  const handleRunAiSync = async () => {
    const textPayload =
      mode === 'edit' ? rawText.trim() : lines.map((l) => l.text).join('\n').trim();
    await onAiAutoSync(track, textPayload || undefined);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-studio-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ev-border px-6 py-4">
          <div className="min-w-0">
            <h2 id="sync-studio-title" className="font-display text-lg font-semibold text-ev-text truncate">
              Sync Lyrics Studio
            </h2>
            <p className="mt-0.5 text-xs text-ev-muted truncate">
              {track.title} · {track.artist}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isAiSyncing}
              onClick={handleRunAiSync}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-ev-accent px-3.5 py-1.5 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
            >
              {isAiSyncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              <span>{isAiSyncing ? 'AI Syncing...' : 'AI Auto-Sync'}</span>
            </button>

            <div className="flex items-center rounded-lg bg-ev-elevated p-1">
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`relative rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'edit'
                    ? 'text-ev-on-accent'
                    : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                {mode === 'edit' && (
                  <motion.span
                    layoutId="sync-modal-mode-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-md bg-ev-accent"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">1. Edit Text</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (mode === 'edit') applyRawTextToLines();
                  else setMode('tap');
                }}
                className={`relative rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'tap'
                    ? 'text-ev-on-accent'
                    : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                {mode === 'tap' && (
                  <motion.span
                    layoutId="sync-modal-mode-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-md bg-ev-accent"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">2. Tap to Sync</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              aria-label="Close Sync Editor"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Live Transport Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-ev-border bg-ev-sidebar px-6 py-3.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 3))}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover"
              aria-label="Rewind 3 seconds"
              title="Rewind 3s"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-ev-accent text-ev-on-accent transition-transform active:scale-95 hover:opacity-90"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current ml-0.5" />}
            </button>
            <div className="ml-1">
              <div className="font-mono-tabular text-sm font-medium text-ev-text">
                {formatTime(currentTime)} <span className="text-ev-muted">/ {formatTime(track.duration)}</span>
              </div>
              <div className="text-[11px] text-ev-muted">
                {mode === 'tap'
                  ? 'Space to play/pause · Enter or T to stamp line · Left/Right arrows nudge 2s'
                  : 'Paste lyrics and tap AI Auto-Sync for instant word-level timing'}
              </div>
            </div>
          </div>

          {mode === 'tap' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearTimes}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-ev-border px-3 py-2 text-xs font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Times
              </button>
              <button
                type="button"
                onClick={handleStampCurrentLine}
                disabled={lines.length === 0}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent transition-transform active:scale-95 hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                <Timer className="h-4 w-4" />
                Stamp Line {Math.min(cursorIndex + 1, Math.max(1, lines.length))}
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div ref={listContainerRef} className="ev-scroll flex-1 overflow-y-auto p-6">
          {mode === 'edit' ? (
            <div className="space-y-3">
              <label htmlFor="lyric-text-editor" className="block text-sm font-medium text-ev-text">
                Lyric Lines
              </label>
              <textarea
                id="lyric-text-editor"
                rows={12}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={'Enter or paste lyrics here, one line per row...\nGolden arches hold the quiet sun\nShadows lengthen where the still waters run'}
                className="w-full rounded-xl border border-ev-border bg-ev-bg p-4 text-sm leading-relaxed text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none"
              />
              <div className="flex flex-wrap justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isAiSyncing}
                  onClick={handleRunAiSync}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl border border-ev-accent/40 bg-ev-accent/12 px-4 py-2 text-sm font-semibold text-ev-accent hover:bg-ev-accent/20 disabled:opacity-40"
                >
                  {isAiSyncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                  AI Auto-Sync Words
                </button>
                <button
                  type="button"
                  onClick={applyRawTextToLines}
                  disabled={!rawText.trim()}
                  className="min-h-[44px] rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90 disabled:opacity-40"
                >
                  Continue to Tap Sync
                </button>
              </div>
            </div>
          ) : lines.length === 0 ? (
            <div className="py-12 text-center text-sm text-ev-muted">
              Switch to Edit Text to add lyric lines, or click AI Auto-Sync to transcribe and align directly from the track.
            </div>
          ) : (
            <div className="space-y-2">
              {lines.map((item, idx) => {
                const isCursor = idx === cursorIndex;
                return (
                  <div
                    key={item.id}
                    ref={(el) => {
                      lineRefs.current[idx] = el;
                    }}
                    onClick={() => setCursorIndex(idx)}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${
                      isCursor
                        ? 'border-ev-accent/60 bg-ev-accent/12'
                        : 'border-ev-border bg-ev-elevated/40 hover:bg-ev-hover'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="font-mono-tabular w-6 text-xs text-ev-muted">
                        {(idx + 1).toString().padStart(2, '0')}
                      </span>
                      <span
                        className={`truncate text-sm ${
                          isCursor ? 'font-semibold text-ev-text' : 'text-ev-text/85'
                        }`}
                      >
                        {item.text}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.startTime !== null ? (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNudgeLine(idx, -0.15);
                            }}
                            className="rounded-md bg-ev-hover px-2 py-1 text-xs text-ev-muted hover:text-ev-text"
                            title="Nudge earlier by 150ms"
                          >
                            -0.15s
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSeek(item.startTime!);
                            }}
                            className="font-mono-tabular min-w-[64px] rounded-md bg-ev-elevated px-2.5 py-1 text-center text-xs font-medium text-ev-accent"
                            title="Jump to timestamp"
                          >
                            {item.startTime.toFixed(2)}s
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNudgeLine(idx, 0.15);
                            }}
                            className="rounded-md bg-ev-hover px-2 py-1 text-xs text-ev-muted hover:text-ev-text"
                            title="Nudge later by 150ms"
                          >
                            +0.15s
                          </button>
                        </>
                      ) : (
                        <span className="font-mono-tabular text-xs text-ev-muted/60">Untimed</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ev-border bg-ev-sidebar px-6 py-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['lrc', 'ttml', 'srt', 'txt'] as LyricDownloadFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => handleDownload(fmt)}
                disabled={lines.length === 0}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-ev-border bg-ev-elevated px-3 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-ev-accent" />
                .{fmt.toUpperCase()}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-ev-border px-4 py-2 text-sm font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={lines.length === 0}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
            >
              <Check className="h-4 w-4" />
              Save Offline
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
