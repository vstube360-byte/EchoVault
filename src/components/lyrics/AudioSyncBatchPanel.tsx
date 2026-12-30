import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../../types/music';
import { getAudioBlob } from '../../db/vaultDb';
import {
  analyzeTrackLyricsAudio,
  autoFixLyricTimestamps,
  canAutoFixReport,
  LyricsAudioCheckReport,
} from '../../utils/lyricsAudioVerify';
import {
  fastAlignOffsetWithGemini,
  fetchGeminiAlignmentStatus,
  isTrackGeminiChecked,
} from '../../utils/geminiAlignClient';

interface BatchScanEntry {
  track: TrackRecord;
  lyric: LyricRecord;
  report: LyricsAudioCheckReport | null;
  error: string | null;
  fixable: boolean;
  fixed: boolean;
  fixNote: string | null;
}

interface AudioSyncBatchPanelProps {
  tracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  onApplyFixedLyric: (fixedLyric: LyricRecord, summaryLabel: string) => void;
  onApplyFixedLyricsBatch: (
    updates: Array<{ trackId: string; fixedLyric: LyricRecord }>
  ) => Promise<void>;
  onInspectTrack: (track: TrackRecord) => void;
  onOpenVersionsForTrack?: (track: TrackRecord) => void;
}

function formatOffsetLabel(ms: number): string {
  const rounded = Math.round(ms / 50) * 50;
  if (rounded === 0) return '0 ms';
  if (Math.abs(rounded) >= 1000) {
    const sec = (rounded / 1000).toFixed(2).replace(/\.00$/, '');
    return `${rounded > 0 ? '+' : ''}${sec}s`;
  }
  return `${rounded > 0 ? '+' : ''}${rounded} ms`;
}

function describeFix(summary: ReturnType<typeof autoFixLyricTimestamps>): string {
  const parts: string[] = [];
  if (Math.abs(summary.appliedGlobalOffsetMs) >= 150) {
    parts.push(`offset ${formatOffsetLabel(summary.appliedGlobalOffsetMs)}`);
  }
  if (Math.abs(summary.appliedDriftMs) >= 350) {
    parts.push(`drift ${formatOffsetLabel(summary.appliedDriftMs)}`);
  }
  if (summary.snappedLineCount > 0) {
    parts.push(`snapped ${summary.snappedLineCount} line${summary.snappedLineCount === 1 ? '' : 's'}`);
  }
  if (summary.clampedLineCount > 0) {
    parts.push(`clamped ${summary.clampedLineCount}`);
  }
  return parts.length > 0 ? `Fixed ${parts.join(', ')}` : 'Timestamps normalized';
}

export const AudioSyncBatchPanel: React.FC<AudioSyncBatchPanelProps> = ({
  tracks,
  lyricsMap,
  onApplyFixedLyric,
  onApplyFixedLyricsBatch,
  onInspectTrack,
  onOpenVersionsForTrack,
}) => {
  const eligible = useMemo(
    () =>
      tracks
        .map((track) => ({ track, lyric: lyricsMap[track.id] }))
        .filter(
          (item): item is { track: TrackRecord; lyric: LyricRecord } =>
            Boolean(item.lyric) &&
            item.lyric.syncMode !== 'plain' &&
            item.lyric.lines.some((l) => l.startTime >= 0)
        ),
    [tracks, lyricsMap]
  );

  const [entries, setEntries] = useState<BatchScanEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [fixingAll, setFixingAll] = useState(false);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [geminiBatchRunning, setGeminiBatchRunning] = useState(false);
  const [geminiBatchNote, setGeminiBatchNote] = useState<string | null>(null);
  const [geminiBatchTokens, setGeminiBatchTokens] = useState(0);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [currentTitle, setCurrentTitle] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const startedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void fetchGeminiAlignmentStatus().then((status) => {
      if (!cancelled) setGeminiConfigured(status.configured);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const runScan = useCallback(async () => {
    cancelRef.current = false;
    setScanning(true);
    setEntries([]);
    setProgress({ done: 0, total: eligible.length });

    const results: BatchScanEntry[] = [];
    for (let i = 0; i < eligible.length; i++) {
      if (cancelRef.current) break;
      const { track, lyric } = eligible[i];
      setCurrentTitle(track.title);
      try {
        const blob = await getAudioBlob(track.id);
        if (!blob) {
          results.push({
            track,
            lyric,
            report: null,
            error: 'Audio missing offline',
            fixable: false,
            fixed: false,
            fixNote: null,
          });
        } else {
          const report = await analyzeTrackLyricsAudio(track, lyric, blob);
          const fixable = report.verdict !== 'mismatch' && canAutoFixReport(report);
          results.push({
            track,
            lyric,
            report,
            error: null,
            fixable,
            fixed: false,
            fixNote: null,
          });
        }
      } catch {
        results.push({
          track,
          lyric,
          report: null,
          error: 'Could not decode audio',
          fixable: false,
          fixed: false,
          fixNote: null,
        });
      }

      if (cancelRef.current) break;
      setEntries([...results]);
      setProgress({ done: i + 1, total: eligible.length });
      // Yield cleanly so UI stays silky responsive during multi-track scanning
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }

    setCurrentTitle(null);
    setScanning(false);
  }, [eligible]);

  useEffect(() => {
    if (!startedRef.current) {
      startedRef.current = true;
      void runScan();
    }
    return () => {
      cancelRef.current = true;
    };
  }, [runScan]);

  const counts = useMemo(() => {
    let good = 0;
    let fixable = 0;
    let mismatch = 0;
    let fixed = 0;
    for (const e of entries) {
      if (e.fixed) {
        fixed++;
      } else if (e.report?.verdict === 'mismatch') {
        mismatch++;
      } else if (e.fixable) {
        fixable++;
      } else if (e.report?.verdict === 'good') {
        good++;
      }
    }
    return { good, fixable, mismatch, fixed };
  }, [entries]);

  const handleFixSingle = (entry: BatchScanEntry) => {
    if (!entry.report) return;
    const summary = autoFixLyricTimestamps(entry.lyric, entry.report);
    const note = describeFix(summary);
    onApplyFixedLyric(summary.fixedLyric, `${entry.track.title}: ${note}`);
    setEntries((prev) =>
      prev.map((item) =>
        item.track.id === entry.track.id
          ? {
              ...item,
              lyric: summary.fixedLyric,
              fixable: false,
              fixed: true,
              fixNote: note,
            }
          : item
      )
    );
  };

  const handleFixAll = async () => {
    const targets = entries.filter((e) => !e.fixed && e.fixable && e.report);
    if (targets.length === 0) return;
    setFixingAll(true);
    try {
      const updates: Array<{ trackId: string; fixedLyric: LyricRecord }> = [];
      const notesById = new Map<string, { lyric: LyricRecord; note: string }>();
      for (const e of targets) {
        const summary = autoFixLyricTimestamps(e.lyric, e.report!);
        updates.push({ trackId: e.track.id, fixedLyric: summary.fixedLyric });
        notesById.set(e.track.id, { lyric: summary.fixedLyric, note: describeFix(summary) });
      }
      await onApplyFixedLyricsBatch(updates);
      setEntries((prev) =>
        prev.map((item) => {
          const hit = notesById.get(item.track.id);
          if (!hit) return item;
          return {
            ...item,
            lyric: hit.lyric,
            fixable: false,
            fixed: true,
            fixNote: hit.note,
          };
        })
      );
    } finally {
      setFixingAll(false);
    }
  };

  const handleGeminiBatchSync = async () => {
    const targets = entries.filter((e) => !e.fixed && !e.error);
    const runTargets = targets.length > 0 ? targets : eligible.map((item) => ({
      track: item.track,
      lyric: item.lyric,
      report: null,
      error: null,
      fixable: false,
      fixed: false,
      fixNote: null,
    }));
    if (runTargets.length === 0) return;

    cancelRef.current = false;
    setGeminiBatchRunning(true);
    setGeminiBatchNote(null);
    setGeminiBatchTokens(0);
    setProgress({ done: 0, total: runTargets.length });

    let skipped = 0;
    let adjusted = 0;
    let alreadyOk = 0;
    let mismatched = 0;
    let tokensTotal = 0;
    const batchUpdates: Array<{ trackId: string; fixedLyric: LyricRecord }> = [];
    const noteMap = new Map<string, { lyric?: LyricRecord; note: string; fixed?: boolean }>();

    try {
      for (let i = 0; i < runTargets.length; i++) {
        if (cancelRef.current) break;
        const target = runTargets[i];
        setCurrentTitle(target.track.title);
        setProgress({ done: i, total: runTargets.length });

        const alreadyChecked = await isTrackGeminiChecked(target.track.id, target.lyric);
        if (alreadyChecked) {
          skipped++;
          setProgress({ done: i + 1, total: runTargets.length });
          continue;
        }

        const blob = await getAudioBlob(target.track.id);
        if (!blob) {
          setProgress({ done: i + 1, total: runTargets.length });
          continue;
        }

        try {
          const res = await fastAlignOffsetWithGemini(target.track, target.lyric, blob);
          if (typeof res.tokensUsed === 'number') {
            tokensTotal += res.tokensUsed;
            setGeminiBatchTokens(tokensTotal);
          }

          if (!res.matchesSong) {
            mismatched++;
            noteMap.set(target.track.id, { note: 'Gemini: lyrics mismatch' });
          } else if (typeof res.offsetDeltaMs === 'number' && Math.abs(res.offsetDeltaMs) >= 250) {
            adjusted++;
            batchUpdates.push({ trackId: target.track.id, fixedLyric: res.alignedLyric });
            noteMap.set(target.track.id, {
              lyric: res.alignedLyric,
              fixed: true,
              note: `Gemini shifted ${formatOffsetLabel(res.offsetDeltaMs)}`,
            });
          } else {
            alreadyOk++;
            noteMap.set(target.track.id, { note: 'Gemini: already synced' });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Gemini error';
          if (msg.toLowerCase().includes('rate limit') || msg.includes('429')) {
            setGeminiBatchNote(
              `Paused at ${i + 1}/${runTargets.length} (rate limit). Click again later to resume—checked songs are skipped automatically.`
            );
            break;
          }
          noteMap.set(target.track.id, { note: msg });
        }

        setProgress({ done: i + 1, total: runTargets.length });
        // Light pacing avoids bursting rate limits across 200 songs
        if (i + 1 < runTargets.length && !cancelRef.current) {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
        }
      }

      if (batchUpdates.length > 0) {
        await onApplyFixedLyricsBatch(batchUpdates);
      }

      setEntries((prev) =>
        prev.map((item) => {
          const hit = noteMap.get(item.track.id);
          if (!hit) return item;
          return {
            ...item,
            ...(hit.lyric ? { lyric: hit.lyric } : {}),
            ...(hit.fixed ? { fixed: true, fixable: false } : {}),
            fixNote: hit.note,
          };
        })
      );

      setGeminiBatchNote((prevNote) => {
        if (prevNote) return prevNote;
        const parts = [`${adjusted} shifted`, `${alreadyOk} already good`];
        if (skipped > 0) parts.push(`${skipped} skipped (cached)`);
        if (mismatched > 0) parts.push(`${mismatched} mismatch`);
        if (tokensTotal > 0) parts.push(`${tokensTotal.toLocaleString()} tokens`);
        return `Gemini Fast Sync done: ${parts.join(', ')}.`;
      });
    } finally {
      setCurrentTitle(null);
      setGeminiBatchRunning(false);
    }
  };

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  if (eligible.length === 0) {
    return (
      <div className="rounded-2xl border border-ev-border bg-ev-elevated/50 p-6 text-center text-sm text-ev-muted">
        No songs with synced lyrics were found in your library yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary & Batch Action Bar */}
      <div className="rounded-2xl border border-ev-border bg-ev-elevated/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ev-text">
              {scanning
                ? `Scanning ${progress.done} of ${progress.total} synced songs…`
                : `Scanned ${entries.length} of ${eligible.length} synced songs`}
            </div>
            <p className="mt-0.5 text-xs text-ev-muted">
              {scanning && currentTitle
                ? `Checking "${currentTitle}" offline`
                : counts.fixable > 0
                ? `${counts.fixable} song${counts.fixable === 1 ? '' : 's'} can be auto-fixed safely. Low-match songs are skipped.`
                : counts.fixed > 0
                ? `Auto-fixed ${counts.fixed} song${counts.fixed === 1 ? '' : 's'}.`
                : 'No automatically fixable sync issues detected.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {scanning || geminiBatchRunning ? (
              <button
                type="button"
                onClick={() => {
                  cancelRef.current = true;
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-surface px-3 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runScan()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-surface px-3 py-2 text-xs font-medium text-ev-text hover:bg-ev-hover"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Re-scan
              </button>
            )}

            {geminiConfigured && !scanning && !geminiBatchRunning && (
              <button
                type="button"
                onClick={() => void handleGeminiBatchSync()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-3.5 py-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90"
                title="Uses a tiny 25s vocal clip per song and skips already-checked songs to minimize Gemini tokens"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Gemini Fast Sync All
              </button>
            )}

            {counts.fixable > 0 && !scanning && !geminiBatchRunning && (
              <button
                type="button"
                disabled={fixingAll}
                onClick={() => void handleFixAll()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-surface px-3 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover disabled:opacity-60"
              >
                {fixingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                Offline Fix ({counts.fixable})
              </button>
            )}
          </div>
        </div>

        {(geminiBatchRunning || geminiBatchNote) && (
          <div className="mt-2.5 rounded-xl border border-ev-accent/25 bg-ev-accent/8 px-3 py-2 text-xs text-ev-text">
            {geminiBatchRunning
              ? `Gemini Fast Sync ${progress.done}/${progress.total}${
                  currentTitle ? ` · "${currentTitle}"` : ''
                }${geminiBatchTokens > 0 ? ` · ${geminiBatchTokens.toLocaleString()} tokens used` : ''}`
              : geminiBatchNote}
          </div>
        )}

        {/* Progress Bar */}
        {(scanning || geminiBatchRunning) && (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-ev-accent transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        {/* Counters */}
        <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2 py-1 text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            Good: {counts.good}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-ev-accent/30 bg-ev-accent/10 px-2 py-1 text-ev-accent">
            <Sparkles className="h-3 w-3" />
            Fixable: {counts.fixable}
          </span>
          {counts.fixed > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2 py-1 text-sky-300">
              <CheckCircle2 className="h-3 w-3" />
              Fixed: {counts.fixed}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/25 bg-rose-500/10 px-2 py-1 text-rose-300">
            <ShieldAlert className="h-3 w-3" />
            Mismatch: {counts.mismatch}
          </span>
        </div>
      </div>

      {/* Results List */}
      <div className="ev-scroll max-h-[48dvh] space-y-1.5 overflow-y-auto pr-0.5">
        {entries.map((entry) => {
          const r = entry.report;
          const badge = entry.fixed
            ? {
                label: 'Fixed',
                className: 'border-sky-400/30 bg-sky-500/15 text-sky-300',
                icon: <CheckCircle2 className="h-3.5 w-3.5 text-sky-400" />,
              }
            : entry.error
            ? {
                label: 'Error',
                className: 'border-white/15 bg-white/5 text-ev-muted',
                icon: <AlertTriangle className="h-3.5 w-3.5 text-ev-muted" />,
              }
            : r?.verdict === 'mismatch'
            ? {
                label: 'Mismatch',
                className: 'border-rose-400/30 bg-rose-500/15 text-rose-300',
                icon: <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />,
              }
            : r?.verdict === 'drift'
            ? {
                label: 'Drift',
                className: 'border-amber-400/30 bg-amber-500/15 text-amber-300',
                icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />,
              }
            : r?.verdict === 'offset'
            ? {
                label: `Off ${formatOffsetLabel(r.offsetDeltaMs)}`,
                className: 'border-ev-accent/35 bg-ev-accent/15 text-ev-accent',
                icon: <Clock className="h-3.5 w-3.5 text-ev-accent" />,
              }
            : {
                label: entry.fixable ? 'Tweakable' : 'Good',
                className: entry.fixable
                  ? 'border-ev-accent/30 bg-ev-accent/10 text-ev-accent'
                  : 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300',
                icon: entry.fixable ? (
                  <Sparkles className="h-3.5 w-3.5 text-ev-accent" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ),
              };

          return (
            <div
              key={entry.track.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-ev-border bg-ev-elevated/40 px-3.5 py-2.5"
            >
              <button
                type="button"
                onClick={() => onInspectTrack(entry.track)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                title="Inspect this song's waveform"
              >
                <span className="shrink-0">{badge.icon}</span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-ev-text">
                    {entry.track.title}
                  </div>
                  <div className="truncate text-[11px] text-ev-muted">
                    {entry.fixNote
                      ? entry.fixNote
                      : entry.error
                      ? entry.error
                      : r
                      ? `${r.overallScore}% · ${r.headline}`
                      : ''}
                  </div>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={`hidden rounded-md border px-1.5 py-0.5 text-[10px] font-medium sm:inline-flex ${badge.className}`}
                >
                  {badge.label}
                </span>

                {entry.fixable && !entry.fixed && (
                  <button
                    type="button"
                    onClick={() => handleFixSingle(entry)}
                    className="cursor-pointer rounded-lg bg-ev-accent/20 px-2.5 py-1.5 text-[11px] font-semibold text-ev-accent hover:bg-ev-accent/30"
                  >
                    Fix
                  </button>
                )}

                {r?.verdict === 'mismatch' && onOpenVersionsForTrack && (
                  <button
                    type="button"
                    onClick={() => onOpenVersionsForTrack(entry.track)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-ev-border bg-ev-surface px-2 py-1.5 text-[11px] font-medium text-ev-text hover:bg-ev-hover"
                  >
                    <Layers className="h-3 w-3 text-ev-accent" />
                    Versions
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
