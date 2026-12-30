import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  CopyPlus,
  Download,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  Timer,
  Trash2,
  Type,
  Users,
  X,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../types/music';
import { downloadLyricsFile, LyricDownloadFormat } from '../utils/lyricsParser';
import { formatTime } from '../utils/audioMetadata';
import { getPlaybackTimeSnapshot, usePlaybackTime } from '../utils/backgroundStore';
import {
  autoDistributeWordTimings,
  buildLyricRecordFromMaker,
  createMakerLineId,
  detectMakerSyncMode,
  formatMakerText,
  joinMakerWordsText,
  MakerLine,
  MakerWord,
  makerLinesFromLyricRecord,
  parseMakerText,
  roundSec,
  syncWordsFromText,
} from '../utils/lyrics/makerUtils';
import { WordSyncPanel } from './lyrics/WordSyncPanel';

const SyncModalClock: React.FC<{ isCurrentTrack: boolean; duration: number }> = ({
  isCurrentTrack,
  duration,
}) => {
  const playbackTime = usePlaybackTime();
  const currentTime = isCurrentTrack ? playbackTime : 0;
  return (
    <div className="font-mono-tabular text-sm font-medium text-ev-text">
      {formatTime(currentTime)} <span className="text-ev-muted">/ {formatTime(duration)}</span>
    </div>
  );
};

interface LyricsSyncModalProps {
  isOpen: boolean;
  track: TrackRecord;
  existingLyric: LyricRecord | null;
  isCurrentTrack?: boolean;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSaveLyrics: (lyric: LyricRecord) => void;
  onClose: () => void;
}

type StudioMode = 'edit' | 'tap' | 'word';

const SPEAKER_CYCLE = ['', 'v1', 'v2', 'v3'] as const;

export const LyricsSyncModal: React.FC<LyricsSyncModalProps> = ({
  isOpen,
  track,
  existingLyric,
  isCurrentTrack = false,
  isPlaying,
  onTogglePlay,
  onSeek,
  onSaveLyrics,
  onClose,
}) => {
  const [mode, setMode] = useState<StudioMode>('tap');
  const [rawText, setRawText] = useState('');
  const [lines, setLines] = useState<MakerLine[]>([]);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [wordLayer, setWordLayer] = useState<'main' | 'bg'>('main');
  const [wordCursorIndex, setWordCursorIndex] = useState(0);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);

  const keyHandlersRef = useRef<{
    onClose: () => void;
    onTogglePlay: () => void;
    onSeek: (time: number) => void;
    onStampLine: () => void;
    onStampWord: () => void;
    onStampWordEnd: () => void;
    onPrevLine: () => void;
    onNextLine: () => void;
    mode: StudioMode;
    isCurrentTrack: boolean;
    duration: number;
  }>({
    onClose,
    onTogglePlay,
    onSeek,
    onStampLine: () => {},
    onStampWord: () => {},
    onStampWordEnd: () => {},
    onPrevLine: () => {},
    onNextLine: () => {},
    mode,
    isCurrentTrack,
    duration: track.duration,
  });

  useEffect(() => {
    if (!isOpen) return;
    if (existingLyric && existingLyric.lines.length > 0) {
      const mapped = makerLinesFromLyricRecord(existingLyric);
      setLines(mapped);
      setRawText(formatMakerText(mapped));
      const firstUntimed = mapped.findIndex((m) => m.startTime === null);
      setCursorIndex(firstUntimed >= 0 ? firstUntimed : 0);
      setWordLayer('main');
      setWordCursorIndex(0);
      setMode(existingLyric.syncMode === 'word' ? 'word' : 'tap');
    } else {
      setLines([]);
      setRawText('');
      setCursorIndex(0);
      setWordLayer('main');
      setWordCursorIndex(0);
      setMode('edit');
    }
  }, [isOpen, existingLyric, track.id]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const h = keyHandlersRef.current;
      if (e.code === 'Escape') {
        e.preventDefault();
        h.onClose();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const nowTime = h.isCurrentTrack ? getPlaybackTimeSnapshot() : 0;
      if (e.code === 'Space') {
        e.preventDefault();
        h.onTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        h.onSeek(Math.max(0, nowTime - 2));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        h.onSeek(Math.min(h.duration || nowTime + 2, nowTime + 2));
      } else if (h.mode === 'tap' && (e.code === 'KeyT' || e.code === 'Enter')) {
        e.preventDefault();
        h.onStampLine();
      } else if (h.mode === 'word') {
        if (e.code === 'KeyW' || e.code === 'Enter') {
          e.preventDefault();
          h.onStampWord();
        } else if (e.code === 'KeyE') {
          e.preventDefault();
          h.onStampWordEnd();
        } else if (e.code === 'BracketLeft') {
          e.preventDefault();
          h.onPrevLine();
        } else if (e.code === 'BracketRight') {
          e.preventDefault();
          h.onNextLine();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Auto-scroll active line in line-sync mode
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

  const syncModeBadge = detectMakerSyncMode(lines);
  const safeCursor = Math.min(Math.max(0, cursorIndex), Math.max(0, lines.length - 1));

  const switchToMode = (nextMode: StudioMode) => {
    if (nextMode === 'edit') {
      setRawText(formatMakerText(lines));
      setMode('edit');
      return;
    }
    if (mode === 'edit') {
      const parsed = parseMakerText(rawText, lines);
      setLines(parsed);
      setCursorIndex((prev) => Math.min(prev, Math.max(0, parsed.length - 1)));
      setWordCursorIndex(0);
      setWordLayer('main');
    }
    setMode(nextMode);
  };

  const applyRawTextToLines = (targetMode: StudioMode = 'tap') => {
    const next = parseMakerText(rawText, lines);
    setLines(next);
    setCursorIndex(0);
    setWordCursorIndex(0);
    setWordLayer('main');
    setMode(targetMode);
  };

  const handleStampCurrentLine = () => {
    if (lines.length === 0 || safeCursor >= lines.length) return;
    const liveTime = isCurrentTrack ? getPlaybackTimeSnapshot() : 0;
    const stamped = roundSec(liveTime, 2);
    setLines((prev) =>
      prev.map((item, idx) => (idx === safeCursor ? { ...item, startTime: stamped } : item))
    );
    setCursorIndex((prev) => Math.min(lines.length - 1, prev + 1));
  };

  const handleStampBgLine = (idx: number) => {
    const liveTime = isCurrentTrack ? getPlaybackTimeSnapshot() : 0;
    const stamped = roundSec(liveTime, 2);
    setLines((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, backgroundStartTime: stamped } : item))
    );
  };

  const handleNudgeLine = (idx: number, deltaSec: number) => {
    setLines((prev) =>
      prev.map((item, i) => {
        if (i !== idx || item.startTime === null) return item;
        const nextStart = roundSec(item.startTime + deltaSec, 2);
        const shift = nextStart - item.startTime;
        return {
          ...item,
          startTime: nextStart,
          endTime: item.endTime !== null ? roundSec(item.endTime + shift, 2) : null,
          words: item.words.map((w) => ({
            ...w,
            startTime: w.startTime !== null ? roundSec(w.startTime + shift, 2) : null,
            endTime: w.endTime !== null ? roundSec(w.endTime + shift, 2) : null,
          })),
        };
      })
    );
  };

  const handleNudgeBgLine = (idx: number, deltaSec: number) => {
    setLines((prev) =>
      prev.map((item, i) => {
        if (i !== idx || item.backgroundStartTime === null) return item;
        const nextStart = roundSec(item.backgroundStartTime + deltaSec, 2);
        const shift = nextStart - item.backgroundStartTime;
        return {
          ...item,
          backgroundStartTime: nextStart,
          backgroundEndTime:
            item.backgroundEndTime !== null ? roundSec(item.backgroundEndTime + shift, 2) : null,
          backgroundWords: item.backgroundWords.map((w) => ({
            ...w,
            startTime: w.startTime !== null ? roundSec(w.startTime + shift, 2) : null,
            endTime: w.endTime !== null ? roundSec(w.endTime + shift, 2) : null,
          })),
        };
      })
    );
  };

  const handleCycleSpeaker = (idx: number) => {
    setLines((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const cur = (item.speaker || '').toLowerCase();
        const pos = SPEAKER_CYCLE.indexOf(cur as (typeof SPEAKER_CYCLE)[number]);
        const next = SPEAKER_CYCLE[(pos + 1) % SPEAKER_CYCLE.length];
        return { ...item, speaker: next || undefined };
      })
    );
  };

  const handleToggleBgOnly = (idx: number) => {
    setLines((prev) =>
      prev.map((item, i) =>
        i === idx ? { ...item, isBackgroundOnly: !item.isBackgroundOnly } : item
      )
    );
  };

  const handleAddSubLyric = (idx: number) => {
    setLines((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const existingBg = item.backgroundText.trim();
        if (existingBg) return item;
        return {
          ...item,
          backgroundText: 'backing vocal',
          backgroundStartTime: item.startTime,
          backgroundEndTime: item.endTime,
          backgroundWords: syncWordsFromText('backing vocal'),
        };
      })
    );
    if (mode === 'word') {
      setWordLayer('bg');
      setWordCursorIndex(0);
    }
  };

  const handleUpdateSubLyricText = (idx: number, nextBg: string) => {
    setLines((prev) =>
      prev.map((item, i) =>
        i === idx
          ? {
              ...item,
              backgroundText: nextBg,
              backgroundWords: nextBg.trim()
                ? syncWordsFromText(nextBg, item.backgroundWords)
                : [],
              ...(nextBg.trim()
                ? {}
                : { backgroundStartTime: null, backgroundEndTime: null }),
            }
          : item
      )
    );
  };

  const handleRemoveSubLyric = (idx: number) => {
    setLines((prev) =>
      prev.map((item, i) =>
        i === idx
          ? {
              ...item,
              backgroundText: '',
              backgroundStartTime: null,
              backgroundEndTime: null,
              backgroundWords: [],
            }
          : item
      )
    );
    if (wordLayer === 'bg') {
      setWordLayer('main');
      setWordCursorIndex(0);
    }
  };

  const handleAddOverlappingLine = (idx: number) => {
    setLines((prev) => {
      const source = prev[idx];
      if (!source) return prev;
      const nextSpeaker = source.speaker === 'v2' ? 'v1' : 'v2';
      const clone: MakerLine = {
        id: createMakerLineId('dup'),
        text: 'harmony / second lyric',
        startTime: source.startTime,
        endTime: source.endTime,
        words: syncWordsFromText('harmony / second lyric'),
        backgroundText: '',
        backgroundStartTime: null,
        backgroundEndTime: null,
        backgroundWords: [],
        speaker: source.speaker ? nextSpeaker : 'v2',
      };
      const updated = prev.map((item, i) =>
        i === idx && !item.speaker ? { ...item, speaker: 'v1' } : item
      );
      updated.splice(idx + 1, 0, clone);
      return updated;
    });
    setCursorIndex(idx + 1);
  };

  const handleAddBlankLine = () => {
    const newLine: MakerLine = {
      id: createMakerLineId('add'),
      text: 'New lyric line',
      startTime: isCurrentTrack ? roundSec(getPlaybackTimeSnapshot(), 2) : null,
      endTime: null,
      words: syncWordsFromText('New lyric line'),
      backgroundText: '',
      backgroundStartTime: null,
      backgroundEndTime: null,
      backgroundWords: [],
    };
    setLines((prev) => [...prev, newLine]);
    setCursorIndex(lines.length);
  };

  const handleDeleteLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
    setCursorIndex((prev) => Math.max(0, Math.min(prev, lines.length - 2)));
  };

  const handleClearTimes = () => {
    setLines((prev) =>
      prev.map((item) => ({
        ...item,
        startTime: null,
        endTime: null,
        backgroundStartTime: null,
        backgroundEndTime: null,
        words: item.words.map((w) => ({ ...w, startTime: null, endTime: null })),
        backgroundWords: item.backgroundWords.map((w) => ({
          ...w,
          startTime: null,
          endTime: null,
        })),
      }))
    );
    setCursorIndex(0);
    setWordCursorIndex(0);
  };

  // --- Word Sync Handlers ---
  const mutateActiveWords = (updater: (words: MakerWord[], line: MakerLine) => MakerWord[]) => {
    setLines((prev) =>
      prev.map((item, idx) => {
        if (idx !== safeCursor) return item;
        const useBg = wordLayer === 'bg' && Boolean(item.backgroundText.trim());
        const currentWords = useBg ? item.backgroundWords : item.words;
        const nextWords = updater(currentWords, item);
        const joined = joinMakerWordsText(nextWords);
        if (useBg) {
          const firstStart = nextWords.find((w) => w.startTime !== null)?.startTime ?? null;
          return {
            ...item,
            backgroundText: joined || item.backgroundText,
            backgroundWords: nextWords,
            ...(item.backgroundStartTime === null && firstStart !== null
              ? { backgroundStartTime: firstStart }
              : {}),
          };
        }
        const firstStart = nextWords.find((w) => w.startTime !== null)?.startTime ?? null;
        return {
          ...item,
          text: joined || item.text,
          words: nextWords,
          ...(item.startTime === null && firstStart !== null ? { startTime: firstStart } : {}),
        };
      })
    );
  };

  const handleStampCurrentWord = () => {
    const line = lines[safeCursor];
    if (!line) return;
    const useBg = wordLayer === 'bg' && Boolean(line.backgroundText.trim());
    const words = useBg ? line.backgroundWords : line.words;
    if (words.length === 0) return;

    const liveTime = roundSec(isCurrentTrack ? getPlaybackTimeSnapshot() : 0, 2);
    const wIdx = Math.min(Math.max(0, wordCursorIndex), words.length - 1);

    mutateActiveWords((curr) =>
      curr.map((w, i) => {
        if (i === wIdx) {
          return { ...w, startTime: liveTime, endTime: w.endTime !== null && w.endTime > liveTime ? w.endTime : null };
        }
        if (i === wIdx - 1 && w.startTime !== null && liveTime > w.startTime) {
          return { ...w, endTime: liveTime };
        }
        return w;
      })
    );

    if (wIdx < words.length - 1) {
      setWordCursorIndex(wIdx + 1);
    } else if (safeCursor < lines.length - 1) {
      // Automatically move to next line once the final word of this line is stamped
      setCursorIndex(safeCursor + 1);
      setWordLayer('main');
      setWordCursorIndex(0);
    }
  };

  const handleStampWordEnd = () => {
    const line = lines[safeCursor];
    if (!line) return;
    const useBg = wordLayer === 'bg' && Boolean(line.backgroundText.trim());
    const words = useBg ? line.backgroundWords : line.words;
    if (words.length === 0) return;

    const liveTime = roundSec(isCurrentTrack ? getPlaybackTimeSnapshot() : 0, 2);
    const wIdx = Math.min(Math.max(0, wordCursorIndex), words.length - 1);

    mutateActiveWords((curr) =>
      curr.map((w, i) =>
        i === wIdx && w.startTime !== null
          ? { ...w, endTime: Math.max(roundSec(w.startTime + 0.08, 2), liveTime) }
          : w
      )
    );
  };

  const handleAutoSpreadWords = () => {
    const line = lines[safeCursor];
    if (!line) return;
    const useBg = wordLayer === 'bg' && Boolean(line.backgroundText.trim());
    const nextLine = lines[safeCursor + 1];
    const start =
      (useBg ? (line.backgroundStartTime ?? line.startTime) : line.startTime) ??
      (isCurrentTrack ? roundSec(getPlaybackTimeSnapshot(), 2) : 0);
    const end =
      (useBg ? (line.backgroundEndTime ?? line.endTime) : line.endTime) ??
      (nextLine?.startTime && nextLine.startTime > start + 0.5
        ? nextLine.startTime
        : Math.min(track.duration || start + 3.5, start + 3.5));

    mutateActiveWords((curr) => autoDistributeWordTimings(curr, start, end));
  };

  const handleClearLayerWords = () => {
    mutateActiveWords((curr) => curr.map((w) => ({ ...w, startTime: null, endTime: null })));
    setWordCursorIndex(0);
  };

  const handleUpdateWord = (idx: number, patch: Partial<MakerWord>) => {
    mutateActiveWords((curr) => curr.map((w, i) => (i === idx ? { ...w, ...patch } : w)));
  };

  const handleSplitWord = (idx: number) => {
    mutateActiveWords((curr) => {
      const target = curr[idx];
      if (!target) return curr;
      const midChar = Math.max(1, Math.floor(target.text.length / 2));
      const partA = target.text.includes('-')
        ? target.text.split('-')[0]
        : target.text.slice(0, midChar);
      const partB = target.text.includes('-')
        ? target.text.split('-').slice(1).join('-') || 'la'
        : target.text.slice(midChar) || target.text;

      const s = target.startTime;
      const e = target.endTime;
      const midTime =
        s !== null && e !== null && e > s
          ? roundSec(s + (e - s) / 2, 2)
          : s !== null
            ? roundSec(s + 0.25, 2)
            : null;

      const next = [...curr];
      next.splice(
        idx,
        1,
        { text: partA, startTime: s, endTime: midTime, joinWithNext: !target.text.includes(' ') },
        {
          text: partB,
          startTime: midTime,
          endTime: e,
          ...(target.joinWithNext ? { joinWithNext: true } : {}),
        }
      );
      return next;
    });
  };

  const handleMergeWithNext = (idx: number) => {
    mutateActiveWords((curr) => {
      if (idx >= curr.length - 1) return curr;
      const a = curr[idx];
      const b = curr[idx + 1];
      const merged: MakerWord = {
        text: a.joinWithNext ? `${a.text}${b.text}` : `${a.text} ${b.text}`,
        startTime: a.startTime ?? b.startTime,
        endTime: b.endTime ?? a.endTime,
        ...(b.joinWithNext ? { joinWithNext: true } : {}),
      };
      const next = [...curr];
      next.splice(idx, 2, merged);
      return next;
    });
  };

  const handleAddWord = () => {
    mutateActiveWords((curr) => [...curr, { text: 'word', startTime: null, endTime: null }]);
  };

  const handleDeleteWord = (idx: number) => {
    mutateActiveWords((curr) => (curr.length <= 1 ? curr : curr.filter((_, i) => i !== idx)));
    setWordCursorIndex((prev) => Math.max(0, prev - 1));
  };

  keyHandlersRef.current = {
    onClose,
    onTogglePlay,
    onSeek,
    onStampLine: handleStampCurrentLine,
    onStampWord: handleStampCurrentWord,
    onStampWordEnd: handleStampWordEnd,
    onPrevLine: () => {
      setCursorIndex((prev) => Math.max(0, prev - 1));
      setWordCursorIndex(0);
    },
    onNextLine: () => {
      setCursorIndex((prev) => Math.min(Math.max(0, lines.length - 1), prev + 1));
      setWordCursorIndex(0);
    },
    mode,
    isCurrentTrack,
    duration: track.duration,
  };

  const getCurrentLinesForExport = () =>
    mode === 'edit' ? parseMakerText(rawText, lines) : lines;

  const handleSave = () => {
    const activeLines = getCurrentLinesForExport();
    if (activeLines.length === 0) return;
    const rec = buildLyricRecordFromMaker(activeLines, track);
    onSaveLyrics(rec);
    onClose();
  };

  const handleDownload = (format: LyricDownloadFormat) => {
    const activeLines = getCurrentLinesForExport();
    if (activeLines.length === 0) return;
    const rec = buildLyricRecordFromMaker(activeLines, track);
    downloadLyricsFile(rec, track, format);
  };

  const modeTabs: Array<{ id: StudioMode; label: string }> = [
    { id: 'edit', label: '1. Edit Text' },
    { id: 'tap', label: '2. Line Sync' },
    { id: 'word', label: '3. Word Sync' },
  ];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-[9997] flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-studio-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-ev-border bg-ev-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ev-border px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                id="sync-studio-title"
                className="font-display truncate text-lg font-semibold text-ev-text"
              >
                Lyrics Maker
              </h2>
              <span className="rounded-md border border-ev-border bg-ev-elevated px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ev-accent">
                {syncModeBadge === 'word'
                  ? 'Word-synced'
                  : syncModeBadge === 'line'
                    ? 'Line-synced'
                    : 'Plain'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-ev-muted">
              {track.title} · {track.artist}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-ev-elevated p-1">
              {modeTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchToMode(tab.id)}
                  className={`relative rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === tab.id ? 'text-ev-on-accent' : 'text-ev-muted hover:text-ev-text'
                  }`}
                >
                  {mode === tab.id && (
                    <motion.span
                      layoutId="sync-modal-mode-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                      className="pointer-events-none absolute inset-0 rounded-md bg-ev-accent"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              aria-label="Close Lyrics Maker"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Live Transport Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ev-border bg-ev-sidebar px-5 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                onSeek(Math.max(0, (isCurrentTrack ? getPlaybackTimeSnapshot() : 0) - 3))
              }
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
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>
            <div className="ml-1">
              <SyncModalClock isCurrentTrack={isCurrentTrack} duration={track.duration} />
              <div className="text-[11px] text-ev-muted">
                {mode === 'word'
                  ? 'Space play/pause · W/Enter stamp word · E set end · [ / ] line'
                  : mode === 'tap'
                    ? 'Space play/pause · Enter/T stamp line · Arrows nudge 2s'
                    : 'Use "Main | Sub" or "Main (bg)" for multiple lyrics in one line'}
              </div>
            </div>
          </div>

          {mode === 'tap' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearTimes}
                className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-ev-border px-3 py-1.5 text-xs font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Times
              </button>
              <button
                type="button"
                onClick={handleStampCurrentLine}
                disabled={lines.length === 0}
                className="flex min-h-[42px] items-center gap-2 rounded-xl bg-ev-accent px-4 py-2 text-sm font-semibold text-ev-on-accent transition-transform active:scale-95 hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                <Timer className="h-4 w-4" />
                Stamp Line {Math.min(safeCursor + 1, Math.max(1, lines.length))}
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div ref={listContainerRef} className="ev-scroll flex-1 overflow-y-auto p-5 sm:p-6">
          {mode === 'edit' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="lyric-text-editor"
                  className="block text-sm font-medium text-ev-text"
                >
                  Lyric Lines
                </label>
                <span className="text-[11px] text-ev-muted">
                  One line per row · supports multiple lyrics per line &amp; duets
                </span>
              </div>

              <div className="rounded-xl border border-ev-border bg-ev-elevated/45 px-3.5 py-2.5 text-[11px] text-ev-muted leading-relaxed">
                <span className="font-semibold text-ev-text">Quick syntax:</span>{' '}
                <code className="rounded bg-ev-bg px-1.5 py-0.5 text-ev-accent">
                  Main lyric | Second lyric
                </code>{' '}
                or{' '}
                <code className="rounded bg-ev-bg px-1.5 py-0.5 text-ev-accent">
                  Main (backing vocal)
                </code>{' '}
                for 2 lyrics in one line ·{' '}
                <code className="rounded bg-ev-bg px-1.5 py-0.5 text-ev-accent">v2: Line</code>{' '}
                for duet speaker ·{' '}
                <code className="rounded bg-ev-bg px-1.5 py-0.5 text-ev-accent">(ooh yeah)</code>{' '}
                for background-only.
              </div>

              <textarea
                id="lyric-text-editor"
                rows={12}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={
                  'Hold me closer | yeah don\'t let go\nv2: Under neon skies (still waiting)\n(ooh yeah)\nWe run until the morning light'
                }
                className="w-full rounded-xl border border-ev-border bg-ev-bg p-4 text-sm leading-relaxed text-ev-text placeholder:text-ev-muted/60 focus:border-ev-accent focus:outline-none"
              />
              <div className="flex flex-wrap justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => applyRawTextToLines('word')}
                  disabled={!rawText.trim()}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-4 py-2 text-sm font-medium text-ev-text hover:bg-ev-hover disabled:opacity-40"
                >
                  <Type className="h-4 w-4 text-ev-accent" />
                  Go to Word Sync
                </button>
                <button
                  type="button"
                  onClick={() => applyRawTextToLines('tap')}
                  disabled={!rawText.trim()}
                  className="min-h-[42px] rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90 disabled:opacity-40"
                >
                  Continue to Line Sync
                </button>
              </div>
            </div>
          ) : mode === 'word' ? (
            <WordSyncPanel
              lines={lines}
              lineIndex={safeCursor}
              layer={wordLayer}
              wordIndex={wordCursorIndex}
              isCurrentTrack={isCurrentTrack}
              onSelectLine={(idx) => {
                setCursorIndex(idx);
                setWordLayer('main');
                setWordCursorIndex(0);
              }}
              onSelectLayer={(layer) => {
                setWordLayer(layer);
                setWordCursorIndex(0);
              }}
              onSelectWord={(idx) => setWordCursorIndex(idx)}
              onSeek={onSeek}
              onStampWord={handleStampCurrentWord}
              onStampWordEnd={handleStampWordEnd}
              onAutoSpread={handleAutoSpreadWords}
              onClearLayerWords={handleClearLayerWords}
              onUpdateWord={handleUpdateWord}
              onSplitWord={handleSplitWord}
              onMergeWithNext={handleMergeWithNext}
              onAddWord={handleAddWord}
              onDeleteWord={handleDeleteWord}
              onAddSubLyric={handleAddSubLyric}
            />
          ) : lines.length === 0 ? (
            <div className="py-12 text-center text-sm text-ev-muted">
              Switch to Edit Text to add lyric lines, then continue to Line Sync or Word Sync.
            </div>
          ) : (
            <div className="space-y-2.5">
              {lines.map((item, idx) => {
                const isCursor = idx === safeCursor;
                const timedMainWords = item.words.filter((w) => w.startTime !== null).length;
                const hasBg = Boolean(item.backgroundText.trim());
                return (
                  <div
                    key={item.id}
                    ref={(el) => {
                      lineRefs.current[idx] = el;
                    }}
                    onClick={() => setCursorIndex(idx)}
                    className={`cursor-pointer rounded-xl border px-3.5 py-3 transition-colors ${
                      isCursor
                        ? 'border-ev-accent/60 bg-ev-accent/10'
                        : 'border-ev-border bg-ev-elevated/40 hover:bg-ev-hover/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="font-mono-tabular w-6 shrink-0 text-xs text-ev-muted">
                          {(idx + 1).toString().padStart(2, '0')}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCycleSpeaker(idx);
                          }}
                          className={`flex h-6 shrink-0 items-center gap-0.5 rounded-md border px-1.5 text-[10px] font-semibold uppercase transition-colors ${
                            item.speaker
                              ? 'border-ev-accent/45 bg-ev-accent/15 text-ev-accent'
                              : 'border-ev-border bg-ev-surface text-ev-muted/70 hover:text-ev-text'
                          }`}
                          title="Cycle duet speaker (aligns different speakers left/right)"
                        >
                          <Users className="h-2.5 w-2.5" />
                          {item.speaker || '—'}
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleBgOnly(idx);
                          }}
                          className={`h-6 shrink-0 rounded-md border px-1.5 text-[10px] font-semibold uppercase transition-colors ${
                            item.isBackgroundOnly
                              ? 'border-sky-400/40 bg-sky-500/15 text-sky-300'
                              : 'border-ev-border bg-ev-surface text-ev-muted/60 hover:text-ev-text'
                          }`}
                          title="Toggle background-only ad-lib line"
                        >
                          BG
                        </button>

                        <input
                          type="text"
                          value={item.text}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? { ...l, text: val, words: syncWordsFromText(val, l.words) }
                                  : l
                              )
                            );
                          }}
                          aria-label={`Line ${idx + 1} text`}
                          className={`min-w-[120px] flex-1 bg-transparent text-sm focus:rounded-md focus:bg-ev-bg focus:px-2 focus:py-0.5 focus:outline-none ${
                            item.isBackgroundOnly ? 'italic text-ev-muted' : 'text-ev-text'
                          } ${isCursor ? 'font-semibold' : ''}`}
                        />

                        {timedMainWords > 0 && (
                          <span className="font-mono-tabular shrink-0 rounded bg-ev-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-ev-accent">
                            {timedMainWords}/{item.words.length}w
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.startTime !== null ? (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleNudgeLine(idx, -0.15);
                              }}
                              className="rounded-md bg-ev-hover px-1.5 py-1 text-[11px] text-ev-muted hover:text-ev-text"
                              title="Nudge earlier by 150ms"
                            >
                              -0.15
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSeek(item.startTime!);
                              }}
                              className="font-mono-tabular min-w-[58px] rounded-md bg-ev-surface px-2 py-1 text-center text-xs font-medium text-ev-accent border border-ev-border"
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
                              className="rounded-md bg-ev-hover px-1.5 py-1 text-[11px] text-ev-muted hover:text-ev-text"
                              title="Nudge later by 150ms"
                            >
                              +0.15
                            </button>
                          </>
                        ) : (
                          <span className="font-mono-tabular text-xs text-ev-muted/60">
                            Untimed
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Optional secondary/background lyric inside the same line */}
                    {hasBg && (
                      <div
                        className="mt-2 ml-8 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ev-border/70 bg-ev-bg/55 px-2.5 py-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-ev-accent">
                            Sub
                          </span>
                          <input
                            type="text"
                            value={item.backgroundText}
                            onChange={(e) => handleUpdateSubLyricText(idx, e.target.value)}
                            placeholder="Secondary / backing lyric..."
                            aria-label={`Line ${idx + 1} secondary lyric`}
                            className="min-w-[100px] flex-1 bg-transparent text-xs italic text-ev-text focus:outline-none"
                          />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStampBgLine(idx)}
                            className="rounded bg-ev-elevated px-2 py-0.5 text-[10px] font-medium text-ev-accent hover:bg-ev-hover"
                            title="Stamp sub-lyric start time to live playback"
                          >
                            Stamp
                          </button>
                          {item.backgroundStartTime !== null && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleNudgeBgLine(idx, -0.15)}
                                className="rounded bg-ev-hover px-1 py-0.5 text-[10px] text-ev-muted hover:text-ev-text"
                              >
                                -
                              </button>
                              <button
                                type="button"
                                onClick={() => onSeek(item.backgroundStartTime!)}
                                className="font-mono-tabular text-[11px] text-ev-accent px-1"
                              >
                                {item.backgroundStartTime.toFixed(2)}s
                              </button>
                              <button
                                type="button"
                                onClick={() => handleNudgeBgLine(idx, 0.15)}
                                className="rounded bg-ev-hover px-1 py-0.5 text-[10px] text-ev-muted hover:text-ev-text"
                              >
                                +
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setCursorIndex(idx);
                              setWordLayer('bg');
                              setWordCursorIndex(0);
                              setMode('word');
                            }}
                            className="rounded bg-ev-elevated px-1.5 py-0.5 text-[10px] font-medium text-ev-muted hover:text-ev-text"
                            title="Time words on this sub-lyric"
                          >
                            Words
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveSubLyric(idx)}
                            className="flex h-5 w-5 items-center justify-center rounded text-ev-muted hover:text-red-400"
                            aria-label="Remove secondary lyric"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Per-line quick actions */}
                    <div
                      className="mt-2 ml-8 flex flex-wrap items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!hasBg && (
                        <button
                          type="button"
                          onClick={() => handleAddSubLyric(idx)}
                          className="flex h-6 items-center gap-1 rounded-md border border-ev-border bg-ev-surface px-2 text-[10px] font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                          title="Add a second lyric right inside this same line"
                        >
                          <Layers className="h-3 w-3 text-ev-accent" />
                          + Sub-lyric
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAddOverlappingLine(idx)}
                        className="flex h-6 items-center gap-1 rounded-md border border-ev-border bg-ev-surface px-2 text-[10px] font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                        title="Add another simultaneous lyric line at the exact same timestamp"
                      >
                        <CopyPlus className="h-3 w-3 text-ev-accent" />
                        + Same Time
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCursorIndex(idx);
                          setWordLayer('main');
                          setWordCursorIndex(0);
                          setMode('word');
                        }}
                        className="flex h-6 items-center gap-1 rounded-md border border-ev-border bg-ev-surface px-2 text-[10px] font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                        title="Time individual words in this line"
                      >
                        <Type className="h-3 w-3 text-ev-accent" />
                        Words
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLine(idx)}
                        className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-ev-muted hover:bg-red-500/15 hover:text-red-400"
                        aria-label={`Delete line ${idx + 1}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleAddBlankLine}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-ev-border py-2.5 text-xs font-medium text-ev-muted hover:border-ev-accent/50 hover:text-ev-text"
              >
                <Plus className="h-3.5 w-3.5 text-ev-accent" />
                Add Lyric Line
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ev-border bg-ev-sidebar px-5 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['lrc', 'ttml', 'yaml', 'srt', 'txt'] as LyricDownloadFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => handleDownload(fmt)}
                disabled={mode === 'edit' ? !rawText.trim() : lines.length === 0}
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
              className="min-h-[40px] rounded-xl border border-ev-border px-4 py-2 text-sm font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={mode === 'edit' ? !rawText.trim() : lines.length === 0}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-ev-accent px-5 py-2 text-sm font-semibold text-ev-on-accent hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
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
