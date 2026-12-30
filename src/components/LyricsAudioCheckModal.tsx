import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  Clock,
  Info,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../types/music';
import { getAudioBlob, getCachedMetaJson } from '../db/vaultDb';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import {
  analyzeTrackLyricsAudio,
  autoFixLyricTimestamps,
  autoFixSingleLine,
  canAutoFixReport,
  getLyricBackupMetaKey,
  LineAudioCheck,
  LineCheckStatus,
  LineFixChange,
  LyricsAudioCheckReport,
} from '../utils/lyricsAudioVerify';
import {
  alignLyricsWithGemini,
  fastAlignOffsetWithGemini,
  fetchGeminiAlignmentStatus,
  GeminiAlignmentStatus,
} from '../utils/geminiAlignClient';
import { AudioSyncBatchPanel } from './lyrics/AudioSyncBatchPanel';

interface LyricsAudioCheckModalProps {
  track: TrackRecord;
  lyric: LyricRecord | null;
  isCurrentTrack: boolean;
  onApplyOffset: (trackId: string, offsetMs: number) => void;
  onApplyFixedLyric?: (fixedLyric: LyricRecord, summaryLabel: string) => void;
  onResetFixedLyric?: (trackId: string) => Promise<boolean>;
  onApplyFixedLyricsBatch?: (
    updates: Array<{ trackId: string; fixedLyric: LyricRecord }>
  ) => Promise<void>;
  allTracks?: TrackRecord[];
  lyricsMap?: Record<string, LyricRecord>;
  onSelectTrack?: (track: TrackRecord) => void;
  onSeekToTrackTime: (timeSec: number) => void;
  onOpenVersions?: () => void;
  onOpenVersionsForTrack?: (track: TrackRecord) => void;
  onOpenSyncEditor?: () => void;
  onClose: () => void;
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

function getStatusStyle(status: LineCheckStatus): {
  label: string;
  badge: string;
  bar: string;
  canvas: string;
} {
  switch (status) {
    case 'aligned':
      return {
        label: 'Aligned',
        badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
        bar: 'bg-emerald-400',
        canvas: 'rgba(52, 211, 153, 0.72)',
      };
    case 'early':
      return {
        label: 'Early',
        badge: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
        bar: 'bg-amber-400',
        canvas: 'rgba(251, 191, 36, 0.82)',
      };
    case 'late':
      return {
        label: 'Late',
        badge: 'bg-orange-500/15 text-orange-300 border-orange-400/30',
        bar: 'bg-orange-400',
        canvas: 'rgba(251, 146, 60, 0.82)',
      };
    case 'silent':
      return {
        label: 'Quiet',
        badge: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
        bar: 'bg-rose-400',
        canvas: 'rgba(251, 113, 133, 0.82)',
      };
    case 'out_of_bounds':
      return {
        label: 'Past End',
        badge: 'bg-red-500/20 text-red-300 border-red-400/35',
        bar: 'bg-red-500',
        canvas: 'rgba(239, 68, 68, 0.9)',
      };
  }
}

const AlignmentTimelineCanvas: React.FC<{
  report: LyricsAudioCheckReport;
  previewMode: 'current' | 'suggested';
  isCurrentTrack: boolean;
  onSeek: (timeSec: number) => void;
}> = ({ report, previewMode, isCurrentTrack, onSeek }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentTime = usePlaybackTime();
  const linesToDraw =
    previewMode === 'suggested' ? report.suggestedLineChecks : report.lineChecks;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssWidth = Math.max(240, canvas.clientWidth || 600);
    const cssHeight = 96;
    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    const dur = Math.max(1, report.audioDurationSec);
    const env = report.envelope;
    const waveTop = 10;
    const waveHeight = 52;
    const baseY = waveTop + waveHeight;
    const laneY = 70;
    const laneH = 14;

    // Subtle background grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    const stepSec = dur > 240 ? 60 : dur > 120 ? 30 : 15;
    for (let t = stepSec; t < dur; t += stepSec) {
      const x = (t / dur) * cssWidth;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssHeight);
      ctx.stroke();
    }

    // Highlight unmatched vocal gaps in subtle rose tint
    if (previewMode === 'current' && report.unmatchedVocalGaps.length > 0) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
      for (const gap of report.unmatchedVocalGaps) {
        const x0 = Math.max(0, (gap.startSec / dur) * cssWidth);
        const x1 = Math.min(cssWidth, (gap.endSec / dur) * cssWidth);
        ctx.fillRect(x0, waveTop, Math.max(2, x1 - x0), waveHeight + laneH + 8);
      }
    }

    // Vocal-band energy area curve
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    const bucketCount = Math.min(cssWidth, env.frameCount);
    for (let i = 0; i < bucketCount; i++) {
      const f0 = Math.floor((i / bucketCount) * env.frameCount);
      const f1 = Math.max(f0 + 1, Math.floor(((i + 1) / bucketCount) * env.frameCount));
      let peak = 0;
      for (let f = f0; f < f1 && f < env.frameCount; f++) {
        if (env.vocalEnergy[f] > peak) peak = env.vocalEnergy[f];
      }
      const x = (i / Math.max(1, bucketCount - 1)) * cssWidth;
      const y = baseY - peak * waveHeight;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(cssWidth, baseY);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, waveTop, 0, baseY);
    grad.addColorStop(0, 'rgba(94, 234, 212, 0.58)');
    grad.addColorStop(1, 'rgba(94, 234, 212, 0.08)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Baseline divider between waveform and lyric segments lane
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(0, baseY + 1);
    ctx.lineTo(cssWidth, baseY + 1);
    ctx.stroke();

    // Lyric line segments lane
    for (const lc of linesToDraw) {
      if (lc.effectiveStartSec > dur || lc.effectiveEndSec < 0) continue;
      const x0 = Math.max(0, (lc.effectiveStartSec / dur) * cssWidth);
      const x1 = Math.min(cssWidth, (lc.effectiveEndSec / dur) * cssWidth);
      ctx.fillStyle = getStatusStyle(lc.status).canvas;
      const w = Math.max(2, x1 - x0);
      ctx.beginPath();
      ctx.roundRect(x0, laneY, w, laneH, 3);
      ctx.fill();
    }

    // Playhead indicator
    if (isCurrentTrack && currentTime >= 0 && currentTime <= dur) {
      const px = (currentTime / dur) * cssWidth;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssHeight);
      ctx.stroke();
    }
  }, [report, previewMode, linesToDraw, isCurrentTrack, currentTime]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * report.audioDurationSec);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      className="h-24 w-full cursor-pointer rounded-xl border border-ev-border bg-black/35"
      title="Click anywhere to jump playback and verify by ear"
      aria-label="Vocal energy and lyric alignment timeline"
    />
  );
};

export const LyricsAudioCheckModal: React.FC<LyricsAudioCheckModalProps> = ({
  track,
  lyric,
  isCurrentTrack,
  onApplyOffset,
  onApplyFixedLyric,
  onResetFixedLyric,
  onApplyFixedLyricsBatch,
  allTracks,
  lyricsMap,
  onSelectTrack,
  onSeekToTrackTime,
  onOpenVersions,
  onOpenVersionsForTrack,
  onOpenSyncEditor,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'song' | 'all'>('song');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<LyricsAudioCheckReport | null>(null);
  const [previewMode, setPreviewMode] = useState<'current' | 'suggested'>('current');
  const [lineFilter, setLineFilter] = useState<'issues' | 'all'>('all');
  const [appliedOffsetMs, setAppliedOffsetMs] = useState<number | null>(null);
  const [lastFixNote, setLastFixNote] = useState<string | null>(null);
  const [lastLineChanges, setLastLineChanges] = useState<LineFixChange[]>([]);
  const [hasBackup, setHasBackup] = useState(false);
  const [geminiStatus, setGeminiStatus] = useState<GeminiAlignmentStatus | null>(null);
  const [isGeminiAligning, setIsGeminiAligning] = useState(false);
  const [geminiProgress, setGeminiProgress] = useState<string | null>(null);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [geminiMismatchWarning, setGeminiMismatchWarning] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    void getCachedMetaJson<LyricRecord>(getLyricBackupMetaKey(track.id)).then((backup) => {
      if (!cancelled) setHasBackup(Boolean(backup));
    });
    return () => {
      cancelled = true;
    };
  }, [track.id, lyric?.updatedAt]);

  useEffect(() => {
    let cancelled = false;
    void fetchGeminiAlignmentStatus().then((status) => {
      if (!cancelled) setGeminiStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const runAnalysis = useCallback(async () => {
    if (!lyric) {
      setLoading(false);
      setError('No lyrics are attached to this track yet.');
      setReport(null);
      return;
    }

    setLoading(true);
    setError(null);
    setAppliedOffsetMs(null);
    try {
      const blob = await getAudioBlob(track.id);
      if (!blob) {
        if (mountedRef.current) {
          setError('Audio file could not be loaded from offline storage.');
          setReport(null);
          setLoading(false);
        }
        return;
      }
      const nextReport = await analyzeTrackLyricsAudio(track, lyric, blob);
      if (!mountedRef.current) return;
      setReport(nextReport);
      setPreviewMode('current');
      const issueCount =
        nextReport.silentLineCount +
        nextReport.outOfBoundsCount +
        nextReport.shiftedLineCount;
      setLineFilter(issueCount > 0 && issueCount < nextReport.lineChecks.length ? 'issues' : 'all');
      setLoading(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Could not decode this audio file for verification.'
      );
      setReport(null);
      setLoading(false);
    }
  }, [track, lyric]);

  useEffect(() => {
    void runAnalysis();
  }, [runAnalysis]);

  const activeLineChecks: LineAudioCheck[] = useMemo(() => {
    if (!report) return [];
    const base = previewMode === 'suggested' ? report.suggestedLineChecks : report.lineChecks;
    if (lineFilter === 'issues') {
      return base.filter((l) => l.status !== 'aligned');
    }
    return base;
  }, [report, previewMode, lineFilter]);

  const hasBatchTab = Boolean(allTracks && lyricsMap && onApplyFixedLyricsBatch && onApplyFixedLyric);

  const canFixAllLines =
    Boolean(report) &&
    Boolean(onApplyFixedLyric) &&
    canAutoFixReport(report!);

  const handleFixAllLines = () => {
    if (!report || !lyric || !onApplyFixedLyric) return;
    const summary = autoFixLyricTimestamps(lyric, report);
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
    const note = parts.length > 0 ? `Fixed ${parts.join(', ')}` : 'All timestamps normalized';
    setLastFixNote(note);
    setLastLineChanges(summary.lineChanges);
    setHasBackup(true);
    onApplyFixedLyric(summary.fixedLyric, note);
  };

  const handleRunGeminiAlign = async (mode: 'offset' | 'full') => {
    if (!lyric || !onApplyFixedLyric) return;
    setIsGeminiAligning(true);
    setGeminiProgress(
      mode === 'offset' ? 'Cutting 25s vocal clip…' : 'Trimming & compressing audio…'
    );
    setGeminiError(null);
    setGeminiMismatchWarning(null);
    try {
      const blob = await getAudioBlob(track.id);
      if (!blob) {
        setGeminiError('Audio file could not be loaded from offline storage.');
        return;
      }
      const res =
        mode === 'offset'
          ? await fastAlignOffsetWithGemini(track, lyric, blob, (label) => {
              if (mountedRef.current) setGeminiProgress(label);
            })
          : await alignLyricsWithGemini(track, lyric, blob, (label) => {
              if (mountedRef.current) setGeminiProgress(label);
            });
      if (!mountedRef.current) return;

      if (!res.matchesSong) {
        setGeminiMismatchWarning(res.summary);
        return;
      }

      if (mode === 'full' && res.alignedLineCount === 0) {
        setGeminiError(res.summary || 'Gemini did not detect matching sung lines in this track.');
        return;
      }

      const tokenNote = res.tokensUsed ? ` (${res.tokensUsed.toLocaleString()} tokens)` : '';
      const note =
        mode === 'offset'
          ? `Gemini Fast Sync: ${res.summary}${tokenNote}`
          : `Gemini aligned ${res.alignedLineCount} line${
              res.alignedLineCount === 1 ? '' : 's'
            } — ${res.summary}${tokenNote}`;
      setLastFixNote(note);
      setLastLineChanges(res.lineChanges);
      if (mode === 'offset' && typeof res.offsetDeltaMs === 'number' && Math.abs(res.offsetDeltaMs) < 250) {
        return;
      }
      setHasBackup(true);
      onApplyFixedLyric(res.alignedLyric, note);
    } catch (err) {
      if (!mountedRef.current) return;
      setGeminiError(err instanceof Error ? err.message : 'Gemini alignment failed.');
    } finally {
      if (mountedRef.current) {
        setIsGeminiAligning(false);
        setGeminiProgress(null);
      }
    }
  };

  const handleFixSingleLine = (lineId: string) => {
    if (!report || !lyric || !onApplyFixedLyric) return;
    const res = autoFixSingleLine(lyric, lineId, report);
    if (!res) return;
    const note = `Fixed line: ${formatTime(Math.max(0, res.change.oldStartSec))} → ${formatTime(
      Math.max(0, res.change.newStartSec)
    )} (${formatOffsetLabel(res.change.shiftMs)})`;
    setLastFixNote(note);
    setLastLineChanges([res.change]);
    setHasBackup(true);
    onApplyFixedLyric(res.fixedLyric, note);
  };

  const handleResetToOriginal = async () => {
    if (!onResetFixedLyric) return;
    const restored = await onResetFixedLyric(track.id);
    if (restored) {
      setHasBackup(false);
      setLastFixNote('Reset lyrics back to original timestamps.');
      setLastLineChanges([]);
      setAppliedOffsetMs(null);
    }
  };

  const canApplySuggestedOffset =
    Boolean(report) &&
    report!.verdict !== 'plain' &&
    appliedOffsetMs === null &&
    Math.abs(report!.offsetDeltaMs) >= 150 &&
    report!.suggestedSyncScore >= report!.currentSyncScore;

  const handleApplyOffset = () => {
    if (!report) return;
    setLastFixNote(null);
    setLastLineChanges([]);
    setHasBackup(true);
    onApplyOffset(track.id, report.suggestedOffsetMs);
    setAppliedOffsetMs(report.suggestedOffsetMs);
    setPreviewMode('suggested');
  };

  const verdictTheme = useMemo(() => {
    switch (report?.verdict) {
      case 'good':
        return {
          wrap: 'border-emerald-400/30 bg-emerald-500/10',
          icon: <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />,
          score: 'text-emerald-300',
        };
      case 'offset':
        return {
          wrap: 'border-ev-accent/40 bg-ev-accent/10',
          icon: <Clock className="h-5 w-5 shrink-0 text-ev-accent" />,
          score: 'text-ev-accent',
        };
      case 'drift':
        return {
          wrap: 'border-amber-400/35 bg-amber-500/10',
          icon: <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />,
          score: 'text-amber-300',
        };
      case 'mismatch':
        return {
          wrap: 'border-rose-400/35 bg-rose-500/12',
          icon: <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400" />,
          score: 'text-rose-300',
        };
      default:
        return {
          wrap: 'border-sky-400/30 bg-sky-500/10',
          icon: <Info className="h-5 w-5 shrink-0 text-sky-400" />,
          score: 'text-sky-300',
        };
    }
  }, [report?.verdict]);

  const issueCount = report
    ? (previewMode === 'suggested' ? report.suggestedLineChecks : report.lineChecks).filter(
        (l) => l.status !== 'aligned'
      ).length
    : 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[10020] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Audio Sync Check"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 12 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-ev-border bg-ev-surface text-ev-text shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ev-border px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-ev-accent/30 bg-ev-accent/12 text-ev-accent">
              <AudioWaveform className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display truncate text-base font-semibold">Audio Sync Check</h3>
              <p className="truncate text-xs text-ev-muted">
                {track.title} · {track.artist}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasBatchTab && (
              <div className="mr-1 flex items-center rounded-xl border border-ev-border bg-ev-elevated p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setActiveTab('song')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                    activeTab === 'song'
                      ? 'bg-ev-surface text-ev-text'
                      : 'text-ev-muted hover:text-ev-text'
                  }`}
                >
                  This Song
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                    activeTab === 'all'
                      ? 'bg-ev-accent/20 text-ev-accent'
                      : 'text-ev-muted hover:text-ev-text'
                  }`}
                >
                  All Songs
                </button>
              </div>
            )}
            {activeTab === 'song' && !loading && (
              <button
                type="button"
                onClick={() => {
                  setLastFixNote(null);
                  void runAnalysis();
                }}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-ev-border bg-ev-elevated text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
                title="Re-analyze audio"
                aria-label="Re-analyze audio"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-ev-border bg-ev-elevated text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="ev-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {activeTab === 'all' && hasBatchTab ? (
            <AudioSyncBatchPanel
              tracks={allTracks!}
              lyricsMap={lyricsMap!}
              onApplyFixedLyric={onApplyFixedLyric!}
              onApplyFixedLyricsBatch={onApplyFixedLyricsBatch!}
              onInspectTrack={(targetTrack) => {
                if (onSelectTrack && targetTrack.id !== track.id) {
                  onSelectTrack(targetTrack);
                }
                setActiveTab('song');
              }}
              onOpenVersionsForTrack={
                onOpenVersionsForTrack
                  ? (targetTrack) => {
                      onClose();
                      onOpenVersionsForTrack(targetTrack);
                    }
                  : undefined
              }
            />
          ) : loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-ev-accent" />
              <p className="mt-3 text-sm font-medium text-ev-text">
                Analyzing vocal energy & timing…
              </p>
              <p className="mt-1 max-w-xs text-xs text-ev-muted">
                Scanning the offline audio track locally to verify vocal peaks, pauses, drift, and
                metadata headers.
              </p>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-5 text-center">
              <ShieldAlert className="mx-auto h-7 w-7 text-rose-400" />
              <p className="mt-2 text-sm font-medium text-ev-text">{error}</p>
              <button
                type="button"
                onClick={() => void runAnalysis()}
                className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-4 py-2 text-xs font-semibold text-ev-on-accent hover:opacity-90"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try Again
              </button>
            </div>
          ) : report ? (
            <>
              {/* Verdict Card */}
              <div className={`rounded-2xl border p-4 ${verdictTheme.wrap}`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 items-start gap-3">
                    {verdictTheme.icon}
                    <div className="min-w-0">
                      <h4 className="font-display text-sm font-semibold text-ev-text sm:text-base">
                        {appliedOffsetMs !== null
                          ? `Offset updated to ${formatOffsetLabel(appliedOffsetMs)}`
                          : report.headline}
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-ev-muted">
                        {appliedOffsetMs !== null
                          ? 'Lyrics have been shifted to line up with the song’s vocal peaks. Play the track or click any line below to confirm by ear.'
                          : report.summary}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={`font-mono-tabular text-2xl font-bold leading-none ${verdictTheme.score}`}>
                      {report.overallScore}%
                    </div>
                    <div className="mt-1 text-[10px] font-medium uppercase tracking-wider text-ev-muted">
                      Score
                    </div>
                  </div>
                </div>

                {/* Primary Actions */}
                {lastFixNote && (
                  <div className="mt-2.5 space-y-1.5 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                    <div>{lastFixNote}</div>
                    {lastLineChanges.length > 0 && (
                      <div className="ev-scroll max-h-24 space-y-0.5 overflow-y-auto border-t border-emerald-400/15 pt-1.5 text-[11px] text-emerald-100/90">
                        {lastLineChanges.slice(0, 12).map((ch) => (
                          <div key={ch.lineId} className="flex items-center justify-between gap-2">
                            <span className="truncate">{ch.text}</span>
                            <span className="shrink-0 font-mono-tabular">
                              {formatTime(Math.max(0, ch.oldStartSec))} →{' '}
                              {formatTime(Math.max(0, ch.newStartSec))} ({formatOffsetLabel(ch.shiftMs)})
                            </span>
                          </div>
                        ))}
                        {lastLineChanges.length > 12 && (
                          <div className="text-[10px] text-emerald-200/75">
                            +{lastLineChanges.length - 12} more lines adjusted
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  {onApplyFixedLyric && geminiStatus?.configured && (
                    <>
                      <button
                        type="button"
                        disabled={isGeminiAligning}
                        onClick={() => void handleRunGeminiAlign('offset')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-ev-accent px-3.5 py-2 text-xs font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-60"
                        title="Lowest-token check using a 25s vocal clip to shift global offset"
                      >
                        {isGeminiAligning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {isGeminiAligning ? geminiProgress || 'Aligning…' : 'Gemini Fast Sync'}
                      </button>
                      <button
                        type="button"
                        disabled={isGeminiAligning}
                        onClick={() => void handleRunGeminiAlign('full')}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-accent/35 bg-ev-accent/10 px-3 py-2 text-xs font-medium text-ev-accent transition-colors hover:bg-ev-accent/20 disabled:opacity-60"
                        title="Re-time every line individually (uses more tokens than Fast Sync)"
                      >
                        Full Line Align
                      </button>
                    </>
                  )}
                  {canFixAllLines && (
                    <button
                      type="button"
                      onClick={handleFixAllLines}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs transition-colors ${
                        geminiStatus?.configured
                          ? 'border border-ev-border bg-ev-elevated font-medium text-ev-text hover:bg-ev-hover'
                          : 'bg-ev-accent font-semibold text-ev-on-accent hover:opacity-90'
                      }`}
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Fix All Lines
                    </button>
                  )}
                  {canApplySuggestedOffset && (
                    <button
                      type="button"
                      onClick={handleApplyOffset}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs transition-colors ${
                        canFixAllLines || geminiStatus?.configured
                          ? 'border border-ev-border bg-ev-elevated font-medium text-ev-text hover:bg-ev-hover'
                          : 'bg-ev-accent font-semibold text-ev-on-accent hover:opacity-90'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Offset Only ({formatOffsetLabel(report.suggestedOffsetMs)})
                    </button>
                  )}
                  {hasBackup && onResetFixedLyric && (
                    <button
                      type="button"
                      onClick={() => void handleResetToOriginal()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
                      title="Restore the original lyrics from before auto-fix"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Fixed Lyrics
                    </button>
                  )}
                  {onOpenVersions && (report.verdict === 'mismatch' || report.verdict === 'drift' || report.verdict === 'plain') && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenVersions();
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                    >
                      <Layers className="h-3.5 w-3.5 text-ev-accent" />
                      Browse Versions
                    </button>
                  )}
                  {onOpenSyncEditor && report.verdict === 'plain' && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSyncEditor();
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover"
                    >
                      <Clock className="h-3.5 w-3.5 text-ev-accent" />
                      Open Sync Editor
                    </button>
                  )}
                </div>
              </div>

              {/* Metric Tiles */}
              {report.verdict !== 'plain' && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-2xl border border-ev-border bg-ev-elevated/60 p-3">
                    <div className="text-[11px] text-ev-muted">Song Match</div>
                    <div className="font-mono-tabular mt-1 text-lg font-semibold text-ev-text">
                      {report.structureMatchScore}%
                    </div>
                  </div>
                  <div className="rounded-2xl border border-ev-border bg-ev-elevated/60 p-3">
                    <div className="text-[11px] text-ev-muted">Vocal Overlap</div>
                    <div className="font-mono-tabular mt-1 text-lg font-semibold text-ev-text">
                      {report.vocalLineCoveragePct}%
                    </div>
                  </div>
                  <div className="rounded-2xl border border-ev-border bg-ev-elevated/60 p-3">
                    <div className="text-[11px] text-ev-muted">Best Offset</div>
                    <div className="font-mono-tabular mt-1 text-lg font-semibold text-ev-text">
                      {formatOffsetLabel(report.suggestedOffsetMs)}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-ev-border bg-ev-elevated/60 p-3">
                    <div className="text-[11px] text-ev-muted">Drift</div>
                    <div className="font-mono-tabular mt-1 text-lg font-semibold text-ev-text">
                      {report.driftMs === null
                        ? '—'
                        : Math.abs(report.driftMs) < 350
                        ? 'Stable'
                        : formatOffsetLabel(report.driftMs)}
                    </div>
                  </div>
                </div>
              )}

              {/* Vocal Envelope + Lyric Timeline */}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-ev-text">
                    Vocal Energy vs Lyrics
                    <span className="ml-2 font-normal text-ev-muted">
                      Click waveform to jump
                    </span>
                  </div>
                  {report.verdict !== 'plain' && Math.abs(report.offsetDeltaMs) >= 150 && (
                    <div className="flex items-center rounded-lg border border-ev-border bg-ev-elevated p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('current')}
                        className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                          previewMode === 'current'
                            ? 'bg-ev-surface text-ev-text'
                            : 'text-ev-muted hover:text-ev-text'
                        }`}
                      >
                        Current ({formatOffsetLabel(report.currentOffsetMs)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('suggested')}
                        className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                          previewMode === 'suggested'
                            ? 'bg-ev-accent/20 text-ev-accent'
                            : 'text-ev-muted hover:text-ev-text'
                        }`}
                      >
                        Suggested ({formatOffsetLabel(report.suggestedOffsetMs)})
                      </button>
                    </div>
                  )}
                </div>

                <AlignmentTimelineCanvas
                  report={report}
                  previewMode={previewMode}
                  isCurrentTrack={isCurrentTrack}
                  onSeek={onSeekToTrackTime}
                />

                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ev-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    Aligned
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    Early / Late
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    Quiet / Past End
                  </span>
                  {report.firstVocalSec !== null && (
                    <span className="ml-auto font-mono-tabular">
                      First vocal: {formatTime(report.firstVocalSec)}
                      {report.firstLyricSec !== null &&
                        ` · First line: ${formatTime(
                          Math.max(0, report.firstLyricSec + report.currentOffsetMs / 1000)
                        )}`}
                    </span>
                  )}
                </div>
              </div>

              {/* Metadata & Unmatched Gap Warnings */}
              {(report.metadataNote || report.unmatchedVocalGaps.length > 0) && (
                <div className="space-y-2">
                  {report.metadataNote && (
                    <div className="flex items-start gap-2 rounded-xl border border-ev-border bg-ev-elevated/50 px-3 py-2 text-xs text-ev-muted">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ev-accent" />
                      <span>{report.metadataNote}</span>
                    </div>
                  )}
                  {report.unmatchedVocalGaps.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/8 px-3 py-2 text-xs text-rose-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      <span>Long vocal section with no lyrics:</span>
                      {report.unmatchedVocalGaps.slice(0, 4).map((gap) => (
                        <button
                          key={`${gap.startSec}-${gap.endSec}`}
                          type="button"
                          onClick={() => onSeekToTrackTime(gap.startSec)}
                          className="font-mono-tabular cursor-pointer rounded-md border border-rose-400/30 bg-rose-500/15 px-1.5 py-0.5 text-[11px] hover:bg-rose-500/25"
                        >
                          {formatTime(gap.startSec)}–{formatTime(gap.endSec)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Per-line Results */}
              {report.lineChecks.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ev-text">
                      Line-by-Line Check ({activeLineChecks.length})
                    </span>
                    <div className="flex items-center rounded-lg border border-ev-border bg-ev-elevated p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setLineFilter('issues')}
                        className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                          lineFilter === 'issues'
                            ? 'bg-ev-surface text-ev-text'
                            : 'text-ev-muted hover:text-ev-text'
                        }`}
                      >
                        Issues ({issueCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLineFilter('all')}
                        className={`cursor-pointer rounded-md px-2 py-1 font-medium transition-colors ${
                          lineFilter === 'all'
                            ? 'bg-ev-surface text-ev-text'
                            : 'text-ev-muted hover:text-ev-text'
                        }`}
                      >
                        All ({report.lineChecks.length})
                      </button>
                    </div>
                  </div>

                  {activeLineChecks.length === 0 ? (
                    <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/8 px-3 py-4 text-center text-xs text-emerald-300">
                      Every timed line looks well-aligned with vocal energy.
                    </div>
                  ) : (
                    <div className="max-h-60 space-y-1 overflow-y-auto rounded-2xl border border-ev-border bg-black/20 p-2 ev-scroll">
                      {activeLineChecks.map((lc) => {
                        const style = getStatusStyle(lc.status);
                        const jumpSec = Math.max(0, lc.effectiveStartSec);
                        const canFixThisLine =
                          Boolean(onApplyFixedLyric) && lc.status !== 'aligned';
                        return (
                          <div
                            key={lc.lineId}
                            className="flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-ev-hover"
                          >
                            <button
                              type="button"
                              onClick={() => onSeekToTrackTime(jumpSec)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                            >
                              <span className="inline-flex shrink-0 items-center gap-1 font-mono-tabular text-[11px] text-ev-muted">
                                <Play className="h-2.5 w-2.5 fill-current opacity-70" />
                                {formatTime(jumpSec)}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs text-ev-text">
                                {lc.text}
                              </span>
                              <span
                                className="hidden h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-white/10 sm:block"
                                title={`Vocal energy: ${Math.round(lc.vocalScore * 100)}%`}
                              >
                                <span
                                  className={`block h-full rounded-full ${style.bar}`}
                                  style={{ width: `${Math.max(6, Math.round(lc.vocalScore * 100))}%` }}
                                />
                              </span>
                              <span
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${style.badge}`}
                              >
                                {style.label}
                                {lc.localShiftMs !== null &&
                                  (lc.status === 'early' || lc.status === 'late') &&
                                  ` ${formatOffsetLabel(lc.localShiftMs)}`}
                              </span>
                            </button>
                            {canFixThisLine && (
                              <button
                                type="button"
                                onClick={() => handleFixSingleLine(lc.lineId)}
                                className="shrink-0 cursor-pointer rounded-md border border-ev-accent/35 bg-ev-accent/15 px-2 py-0.5 text-[10px] font-semibold text-ev-accent transition-colors hover:bg-ev-accent/25"
                                title="Auto-align just this line to the nearest vocal peak"
                              >
                                Fix
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Gemini Alignment Feedback */}
              {geminiMismatchWarning && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>{geminiMismatchWarning}</span>
                </div>
              )}

              {geminiError && (
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {geminiError}
                </div>
              )}

              {geminiStatus && !geminiStatus.configured && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-sky-400/25 bg-sky-500/8 px-3.5 py-3 text-xs text-sky-100/90">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                  <p className="leading-relaxed text-sky-100/80">
                    Gemini lyric alignment is not available on this server right now. You can still
                    use the offline sync check and manual line fixes.
                  </p>
                </div>
              )}

              <p className="text-center text-[11px] text-ev-muted">
                The offline check uses vocal-band energy (300Hz–3.4kHz), so dense instruments can
                affect scores. Use Align with Gemini to match lyrics directly to the vocals.
              </p>
            </>
          ) : null}
        </div>
      </motion.div>
    </motion.div>
  );
};
