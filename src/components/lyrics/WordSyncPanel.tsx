import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  Layers,
  Merge,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-react';
import { usePlaybackTime } from '../../utils/backgroundStore';
import { MakerLine, MakerWord, roundSec } from '../../utils/lyrics/makerUtils';

interface WordSyncPanelProps {
  lines: MakerLine[];
  lineIndex: number;
  layer: 'main' | 'bg';
  wordIndex: number;
  isCurrentTrack: boolean;
  onSelectLine: (idx: number) => void;
  onSelectLayer: (layer: 'main' | 'bg') => void;
  onSelectWord: (idx: number) => void;
  onSeek: (time: number) => void;
  onStampWord: () => void;
  onStampWordEnd: () => void;
  onAutoSpread: () => void;
  onClearLayerWords: () => void;
  onUpdateWord: (idx: number, patch: Partial<MakerWord>) => void;
  onSplitWord: (idx: number) => void;
  onMergeWithNext: (idx: number) => void;
  onAddWord: () => void;
  onDeleteWord: (idx: number) => void;
  onAddSubLyric: (lineIdx: number) => void;
}

const LiveWordPreview: React.FC<{
  words: MakerWord[];
  isCurrentTrack: boolean;
  isBg: boolean;
}> = React.memo(({ words, isCurrentTrack, isBg }) => {
  const playbackTime = usePlaybackTime();
  const now = isCurrentTrack ? playbackTime : -1;

  if (words.length === 0) return null;

  return (
    <div
      className={`rounded-xl border border-ev-border/70 bg-ev-bg/70 px-4 py-3 text-center leading-relaxed ${
        isBg ? 'text-sm italic' : 'text-base sm:text-lg font-medium'
      }`}
    >
      {words.map((w, i) => {
        const ws = w.startTime;
        const we = w.endTime ?? (ws !== null ? ws + 0.5 : null);
        const isActive = ws !== null && we !== null && now >= ws && now <= we;
        const isSung = ws !== null && now > (we ?? ws);
        return (
          <React.Fragment key={`prev_${i}`}>
            <span
              className={`transition-colors duration-75 ${
                isActive
                  ? 'text-ev-accent font-semibold'
                  : isSung
                    ? 'text-ev-text'
                    : 'text-ev-muted/65'
              }`}
            >
              {w.text}
            </span>
            {!w.joinWithNext && i < words.length - 1 ? ' ' : ''}
          </React.Fragment>
        );
      })}
    </div>
  );
});

export const WordSyncPanel: React.FC<WordSyncPanelProps> = ({
  lines,
  lineIndex,
  layer,
  wordIndex,
  isCurrentTrack,
  onSelectLine,
  onSelectLayer,
  onSelectWord,
  onSeek,
  onStampWord,
  onStampWordEnd,
  onAutoSpread,
  onClearLayerWords,
  onUpdateWord,
  onSplitWord,
  onMergeWithNext,
  onAddWord,
  onDeleteWord,
  onAddSubLyric,
}) => {
  const activeLine = lines[lineIndex];
  if (!activeLine) {
    return (
      <div className="py-12 text-center text-sm text-ev-muted">
        Add lyric lines in Edit Text first to time individual words.
      </div>
    );
  }

  const hasBg = Boolean(activeLine.backgroundText.trim());
  const effectiveLayer: 'main' | 'bg' = layer === 'bg' && hasBg ? 'bg' : 'main';
  const words = effectiveLayer === 'bg' ? activeLine.backgroundWords : activeLine.words;
  const safeWordIdx = Math.min(Math.max(0, wordIndex), Math.max(0, words.length - 1));
  const activeWord = words[safeWordIdx] ?? null;
  const timedWordCount = words.filter((w) => w.startTime !== null).length;

  return (
    <div className="space-y-4">
      {/* Line & Layer Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-ev-border bg-ev-elevated/45 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectLine(Math.max(0, lineIndex - 1))}
            disabled={lineIndex <= 0}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover disabled:opacity-35"
            aria-label="Previous line"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <select
            value={lineIndex}
            onChange={(e) => onSelectLine(Number(e.target.value))}
            aria-label="Select line to word-sync"
            className="max-w-[220px] sm:max-w-[320px] truncate rounded-lg border border-ev-border bg-ev-surface px-2.5 py-1.5 text-xs font-medium text-ev-text focus:border-ev-accent focus:outline-none"
          >
            {lines.map((l, idx) => (
              <option key={l.id} value={idx}>
                {String(idx + 1).padStart(2, '0')}
                {l.speaker ? ` [${l.speaker}]` : ''}: {l.text.slice(0, 42)}
                {l.backgroundText.trim() ? ' (+sub)' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onSelectLine(Math.min(lines.length - 1, lineIndex + 1))}
            disabled={lineIndex >= lines.length - 1}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover disabled:opacity-35"
            aria-label="Next line"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasBg ? (
            <div className="flex items-center rounded-lg bg-ev-surface p-0.5 border border-ev-border">
              <button
                type="button"
                onClick={() => onSelectLayer('main')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  effectiveLayer === 'main'
                    ? 'bg-ev-accent text-ev-on-accent'
                    : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                Main Lyric
              </button>
              <button
                type="button"
                onClick={() => onSelectLayer('bg')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  effectiveLayer === 'bg'
                    ? 'bg-ev-accent text-ev-on-accent'
                    : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                Sub-lyric
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onAddSubLyric(lineIndex)}
              className="flex h-8 items-center gap-1 rounded-lg border border-ev-border bg-ev-surface px-2.5 text-xs font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              title="Add a second/background lyric on this same line"
            >
              <Layers className="h-3.5 w-3.5 text-ev-accent" />
              + Sub-lyric
            </button>
          )}
          <span className="font-mono-tabular rounded-md bg-ev-surface px-2 py-1 text-[11px] text-ev-muted border border-ev-border">
            {timedWordCount}/{words.length} timed
          </span>
        </div>
      </div>

      {/* Live Preview */}
      <LiveWordPreview words={words} isCurrentTrack={isCurrentTrack} isBg={effectiveLayer === 'bg'} />

      {/* Word Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onStampWord}
            disabled={words.length === 0}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-ev-accent px-4 py-2 text-xs sm:text-sm font-semibold text-ev-on-accent transition-transform active:scale-95 hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
          >
            <Timer className="h-4 w-4" />
            Stamp Word {activeWord ? `"${activeWord.text}"` : ''}
          </button>
          <button
            type="button"
            onClick={onStampWordEnd}
            disabled={!activeWord || activeWord.startTime === null}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover disabled:opacity-40 whitespace-nowrap"
            title="Stamp the end time of the selected word (shortcut: E)"
          >
            <Flag className="h-3.5 w-3.5 text-ev-accent" />
            Set End
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onAutoSpread}
            disabled={words.length === 0}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ev-border bg-ev-elevated px-3 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover disabled:opacity-40 whitespace-nowrap"
            title="Distribute word timings across this line's start and end time"
          >
            <Sparkles className="h-3.5 w-3.5 text-ev-accent" />
            Auto-Spread
          </button>
          <button
            type="button"
            onClick={onAddWord}
            className="flex min-h-[36px] items-center gap-1 rounded-lg border border-ev-border bg-ev-elevated px-2.5 py-1.5 text-xs font-medium text-ev-text hover:bg-ev-hover whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 text-ev-accent" />
            Word
          </button>
          <button
            type="button"
            onClick={onClearLayerWords}
            disabled={timedWordCount === 0}
            className="flex min-h-[36px] items-center gap-1 rounded-lg border border-ev-border px-2.5 py-1.5 text-xs font-medium text-ev-muted hover:bg-ev-hover hover:text-ev-text disabled:opacity-40 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Word Chips Grid */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-ev-border bg-ev-elevated/25 p-3.5">
        {words.map((w, idx) => {
          const isSelected = idx === safeWordIdx;
          const isTimed = w.startTime !== null;
          return (
            <button
              key={`wchip_${effectiveLayer}_${idx}`}
              type="button"
              onClick={() => onSelectWord(idx)}
              className={`group flex min-w-[60px] flex-col items-center rounded-xl border px-3 py-2 text-left transition-all ${
                isSelected
                  ? 'border-ev-accent bg-ev-accent/18 shadow-sm ring-1 ring-ev-accent/40'
                  : isTimed
                    ? 'border-ev-accent/35 bg-ev-elevated/80 hover:border-ev-accent/60'
                    : 'border-ev-border bg-ev-surface hover:bg-ev-hover'
              }`}
            >
              <span
                className={`text-sm font-medium ${
                  isSelected ? 'text-ev-text font-semibold' : 'text-ev-text/90'
                }`}
              >
                {w.text}
              </span>
              <span
                onClick={(e) => {
                  if (w.startTime !== null) {
                    e.stopPropagation();
                    onSeek(w.startTime);
                  }
                }}
                className={`mt-0.5 font-mono-tabular text-[11px] ${
                  isTimed ? 'text-ev-accent hover:underline' : 'text-ev-muted/60'
                }`}
                title={isTimed ? 'Jump audio to this word' : 'Untimed word'}
              >
                {w.startTime !== null ? `${w.startTime.toFixed(2)}s` : '--'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Word Fine-Tune Bar */}
      {activeWord && (
        <div className="space-y-3 rounded-xl border border-ev-border bg-ev-elevated/45 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-[11px] font-medium text-ev-muted whitespace-nowrap">
                Word {safeWordIdx + 1}:
              </span>
              <input
                type="text"
                value={activeWord.text}
                onChange={(e) => onUpdateWord(safeWordIdx, { text: e.target.value })}
                aria-label="Edit selected word text"
                className="min-w-[100px] max-w-[180px] rounded-lg border border-ev-border bg-ev-surface px-2.5 py-1 text-xs font-medium text-ev-text focus:border-ev-accent focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSplitWord(safeWordIdx)}
                className="flex h-7 items-center gap-1 rounded-md border border-ev-border bg-ev-surface px-2 text-[11px] font-medium text-ev-text hover:bg-ev-hover"
                title="Split word into two timed pieces"
              >
                <Scissors className="h-3 w-3 text-ev-accent" />
                Split
              </button>
              <button
                type="button"
                onClick={() => onMergeWithNext(safeWordIdx)}
                disabled={safeWordIdx >= words.length - 1}
                className="flex h-7 items-center gap-1 rounded-md border border-ev-border bg-ev-surface px-2 text-[11px] font-medium text-ev-text hover:bg-ev-hover disabled:opacity-35"
                title="Merge with next word"
              >
                <Merge className="h-3 w-3 text-ev-accent" />
                Merge Next
              </button>
              <button
                type="button"
                onClick={() => onDeleteWord(safeWordIdx)}
                disabled={words.length <= 1}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-ev-border bg-ev-surface text-ev-muted hover:bg-red-500/15 hover:text-red-400 disabled:opacity-35"
                aria-label="Delete word"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-ev-muted">Start</span>
              <button
                type="button"
                disabled={activeWord.startTime === null}
                onClick={() =>
                  onUpdateWord(safeWordIdx, {
                    startTime: roundSec((activeWord.startTime ?? 0) - 0.05, 2),
                  })
                }
                className="rounded-md bg-ev-surface px-2 py-1 text-[11px] text-ev-muted hover:text-ev-text disabled:opacity-35"
              >
                -0.05s
              </button>
              <span className="font-mono-tabular min-w-[54px] text-center font-medium text-ev-accent">
                {activeWord.startTime !== null ? `${activeWord.startTime.toFixed(2)}s` : '--'}
              </span>
              <button
                type="button"
                disabled={activeWord.startTime === null}
                onClick={() =>
                  onUpdateWord(safeWordIdx, {
                    startTime: roundSec((activeWord.startTime ?? 0) + 0.05, 2),
                  })
                }
                className="rounded-md bg-ev-surface px-2 py-1 text-[11px] text-ev-muted hover:text-ev-text disabled:opacity-35"
              >
                +0.05s
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-ev-muted">End</span>
              <button
                type="button"
                disabled={activeWord.startTime === null}
                onClick={() =>
                  onUpdateWord(safeWordIdx, {
                    endTime: Math.max(
                      roundSec((activeWord.startTime ?? 0) + 0.06, 2),
                      roundSec((activeWord.endTime ?? (activeWord.startTime ?? 0) + 0.3) - 0.05, 2)
                    ),
                  })
                }
                className="rounded-md bg-ev-surface px-2 py-1 text-[11px] text-ev-muted hover:text-ev-text disabled:opacity-35"
              >
                -0.05s
              </button>
              <span className="font-mono-tabular min-w-[54px] text-center font-medium text-ev-text">
                {activeWord.endTime !== null ? `${activeWord.endTime.toFixed(2)}s` : 'auto'}
              </span>
              <button
                type="button"
                disabled={activeWord.startTime === null}
                onClick={() =>
                  onUpdateWord(safeWordIdx, {
                    endTime: roundSec(
                      (activeWord.endTime ?? (activeWord.startTime ?? 0) + 0.3) + 0.05,
                      2
                    ),
                  })
                }
                className="rounded-md bg-ev-surface px-2 py-1 text-[11px] text-ev-muted hover:text-ev-text disabled:opacity-35"
              >
                +0.05s
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="text-[11px] text-ev-muted">
        Tip: Press <strong className="text-ev-text">W</strong> or <strong className="text-ev-text">Enter</strong> to stamp each word while the song plays, <strong className="text-ev-text">E</strong> to set end time, and <strong className="text-ev-text">[</strong> / <strong className="text-ev-text">]</strong> to switch lines.
      </p>
    </div>
  );
};
