import type { LyricLine, LyricRecord, TrackRecord } from '../types/music';
import { getMetaFlag, setMetaFlag } from '../db/vaultDb';
import type { LineFixChange } from './lyricsAudioVerify';

export interface GeminiAlignmentStatus {
  configured: boolean;
  engine: string;
  model: string;
}

export interface GeminiAlignmentResult {
  alignedLyric: LyricRecord;
  matchesSong: boolean;
  summary: string;
  alignedLineCount: number;
  offsetDeltaMs?: number;
  tokensUsed?: number;
  lineChanges: LineFixChange[];
}

// Keep raw audio well under ~2.75 MB so base64 JSON stays safely under Vercel's 4.5 MB body limit.
const MAX_SINGLE_UPLOAD_BYTES = 2.75 * 1024 * 1024;
const CHUNK_WINDOW_SEC = 150;
const CHUNK_OVERLAP_SEC = 3;
const CHUNK_SAMPLE_RATE = 8000;
const FAST_CLIP_SEC = 25;
const FAST_CLIP_LEAD_SEC = 4;
const GEMINI_CHECK_PREFIX = 'gemini_checked_v1::';

const DIRECT_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/webm',
]);

function computeLyricFingerprint(lyric: LyricRecord): string {
  const sample = lyric.lines
    .slice(0, 8)
    .map((l) => `${Math.round(l.startTime * 10)}:${l.text.slice(0, 12)}`)
    .join('|');
  const raw = `${lyric.lines.length}|${lyric.syncMode}|${Math.round(lyric.offsetMs || 0)}|${sample}`;
  let hash = 5381;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) + hash + raw.charCodeAt(i)) | 0;
  }
  return `${lyric.lines.length}_${(hash >>> 0).toString(36)}`;
}

export async function isTrackGeminiChecked(
  trackId: string,
  lyric: LyricRecord
): Promise<boolean> {
  try {
    const stored = await getMetaFlag(`${GEMINI_CHECK_PREFIX}${trackId}`);
    return stored === computeLyricFingerprint(lyric);
  } catch {
    return false;
  }
}

export async function markTrackGeminiChecked(
  trackId: string,
  lyric: LyricRecord
): Promise<void> {
  try {
    await setMetaFlag(`${GEMINI_CHECK_PREFIX}${trackId}`, computeLyricFingerprint(lyric));
  } catch {
    // Non-fatal cache write
  }
}

export async function fetchGeminiAlignmentStatus(): Promise<GeminiAlignmentStatus> {
  try {
    const res = await fetch('/api/lyrics/align/status');
    if (!res.ok) {
      return { configured: false, engine: 'Gemini', model: 'gemini-helium' };
    }
    return (await res.json()) as GeminiAlignmentStatus;
  } catch {
    return { configured: false, engine: 'Gemini', model: 'gemini-helium' };
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio file for Gemini alignment.'));
    reader.readAsDataURL(blob);
  });
}

function encodeMonoWavBase64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return uint8ToBase64(new Uint8Array(buffer));
}

function downmixAndResampleSlice(
  audioBuffer: AudioBuffer,
  startSec: number,
  durationSec: number,
  targetSampleRate: number
): Float32Array {
  const srcRate = audioBuffer.sampleRate;
  const srcStart = Math.max(0, Math.floor(startSec * srcRate));
  const srcEnd = Math.min(audioBuffer.length, Math.floor((startSec + durationSec) * srcRate));
  const srcLen = Math.max(1, srcEnd - srcStart);
  const channels = audioBuffer.numberOfChannels;
  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(audioBuffer.getChannelData(c));
  }

  const outLen = Math.max(1, Math.round((srcLen / srcRate) * targetSampleRate));
  const out = new Float32Array(outLen);
  const ratio = srcRate / targetSampleRate;

  for (let i = 0; i < outLen; i++) {
    const rangeStart = srcStart + Math.floor(i * ratio);
    const rangeEnd = Math.min(srcEnd, Math.max(rangeStart + 1, srcStart + Math.floor((i + 1) * ratio)));
    let sum = 0;
    let count = 0;
    for (let s = rangeStart; s < rangeEnd; s++) {
      let frameSum = 0;
      for (let c = 0; c < channels; c++) {
        frameSum += chData[c][s];
      }
      sum += frameSum / channels;
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
  }

  return out;
}

async function decodeBlobAudio(blob: Blob): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('This browser cannot decode audio files for Gemini alignment.');
  }
  const ctx = new AudioCtx();
  try {
    const buf = await blob.arrayBuffer();
    return await ctx.decodeAudioData(buf);
  } finally {
    await ctx.close().catch(() => {});
  }
}

interface PreparedChunk {
  audioBase64: string;
  mimeType: string;
  chunkOffsetSec: number;
  chunkDurationSec: number;
  trackDurationSec: number;
}

function getTrimBounds(lyric: LyricRecord, totalDur: number): { startSec: number; endSec: number } {
  if (lyric.syncMode === 'plain') {
    return { startSec: 0, endSec: totalDur };
  }
  const timed = lyric.lines.filter((l) => l.text.trim() && l.startTime >= 0);
  if (timed.length < 2) {
    return { startSec: 0, endSec: totalDur };
  }
  const offsetSec = (lyric.offsetMs || 0) / 1000;
  const first = timed[0].startTime + offsetSec;
  const last = Math.max(
    ...timed.map((l) => (l.endTime > l.startTime ? l.endTime : l.startTime + 3) + offsetSec)
  );
  // Trim dead instrumental intros/outros conservatively (keep 6s margin for misaligned files)
  const startSec = Math.max(0, first > 12 ? first - 6 : 0);
  const endSec = Math.min(totalDur, last + 6 < totalDur - 10 ? last + 6 : totalDur);
  return endSec - startSec >= 10 ? { startSec, endSec } : { startSec: 0, endSec: totalDur };
}

async function prepareFullAudioChunks(
  blob: Blob,
  track: TrackRecord,
  lyric: LyricRecord,
  onProgress?: (label: string) => void
): Promise<PreparedChunk[]> {
  const rawMime = (track.mimeType || blob.type || '').split(';')[0]?.trim().toLowerCase();

  // Only bypass re-encoding when the raw file is compact and has negligible dead intro/outro.
  const canSendDirect =
    blob.size <= MAX_SINGLE_UPLOAD_BYTES &&
    DIRECT_MIME_TYPES.has(rawMime) &&
    lyric.syncMode === 'plain';

  if (canSendDirect) {
    const audioBase64 = await blobToBase64(blob);
    return [
      {
        audioBase64,
        mimeType: rawMime,
        chunkOffsetSec: 0,
        chunkDurationSec: track.duration || 0,
        trackDurationSec: track.duration || 0,
      },
    ];
  }

  onProgress?.('Trimming & compressing audio…');
  const decoded = await decodeBlobAudio(blob);
  const totalDur = decoded.duration;
  const { startSec: trimStart, endSec: trimEnd } = getTrimBounds(lyric, totalDur);
  const trimmedDur = Math.max(1, trimEnd - trimStart);
  const maxBytesForWav = MAX_SINGLE_UPLOAD_BYTES - 44;

  // Always use 8kHz mono for minimum upload size & fast processing (speech/vocals stay clear).
  if (Math.ceil(trimmedDur * CHUNK_SAMPLE_RATE) * 2 <= maxBytesForWav) {
    const mono = downmixAndResampleSlice(decoded, trimStart, trimmedDur, CHUNK_SAMPLE_RATE);
    return [
      {
        audioBase64: encodeMonoWavBase64(mono, CHUNK_SAMPLE_RATE),
        mimeType: 'audio/wav',
        chunkOffsetSec: trimStart,
        chunkDurationSec: trimmedDur,
        trackDurationSec: totalDur,
      },
    ];
  }

  // Longer tracks: split into 150s mono 8kHz WAV windows with tight 3s overlap.
  const chunks: PreparedChunk[] = [];
  const step = CHUNK_WINDOW_SEC - CHUNK_OVERLAP_SEC;
  let cursor = trimStart;
  while (cursor < trimEnd) {
    const lenSec = Math.min(CHUNK_WINDOW_SEC, trimEnd - cursor);
    const mono = downmixAndResampleSlice(decoded, cursor, lenSec, CHUNK_SAMPLE_RATE);
    chunks.push({
      audioBase64: encodeMonoWavBase64(mono, CHUNK_SAMPLE_RATE),
      mimeType: 'audio/wav',
      chunkOffsetSec: cursor,
      chunkDurationSec: lenSec,
      trackDurationSec: totalDur,
    });
    if (cursor + lenSec >= trimEnd) break;
    cursor += step;
  }
  return chunks;
}

/**
 * Ultra low-token Gemini sync check & global offset fixer.
 * Sends ONLY a ~25-second mono 8kHz WAV clip around the first vocals (~800 audio tokens)
 * and receives a compact `{ m, o }` JSON response (~10 output tokens).
 */
export async function fastAlignOffsetWithGemini(
  track: TrackRecord,
  lyric: LyricRecord,
  blob: Blob,
  onProgress?: (label: string) => void
): Promise<GeminiAlignmentResult> {
  if (lyric.syncMode === 'plain') {
    // Plain lyrics have no timestamps to shift, so fall back to full alignment.
    return alignLyricsWithGemini(track, lyric, blob, onProgress);
  }

  const offsetSec = (lyric.offsetMs || 0) / 1000;
  const timedLines = lyric.lines.filter((l) => l.text.trim().length > 0 && l.startTime >= 0);
  if (timedLines.length === 0) {
    throw new Error('This lyric record has no timed lines for fast sync.');
  }

  onProgress?.('Cutting 25s vocal clip…');
  const decoded = await decodeBlobAudio(blob);
  const totalDur = decoded.duration;
  const firstEffective = Math.max(0, timedLines[0].startTime + offsetSec);
  const clipStart = Math.max(0, Math.min(Math.max(0, totalDur - FAST_CLIP_SEC), firstEffective - FAST_CLIP_LEAD_SEC));
  const clipDur = Math.min(FAST_CLIP_SEC, Math.max(1, totalDur - clipStart));
  const mono = downmixAndResampleSlice(decoded, clipStart, clipDur, CHUNK_SAMPLE_RATE);
  const audioBase64 = encodeMonoWavBase64(mono, CHUNK_SAMPLE_RATE);

  // Send only the few lines expected near this 25s window, stamped relative to clipStart.
  const windowLines = timedLines
    .filter((l) => {
      const t = l.startTime + offsetSec;
      return t >= clipStart - 6 && t <= clipStart + clipDur + 6;
    })
    .slice(0, 8);
  const linesToSend = (windowLines.length > 0 ? windowLines : timedLines.slice(0, 6)).map((l) => ({
    id: l.id,
    text: l.text.trim(),
    startTime: Math.round((l.startTime + offsetSec - clipStart) * 10) / 10,
  }));

  onProgress?.('Checking vocals with Gemini (low token)…');
  const res = await fetch('/api/lyrics/align', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'offset',
      audioBase64,
      mimeType: 'audio/wav',
      chunkOffsetSec: clipStart,
      chunkDurationSec: clipDur,
      trackDurationSec: totalDur,
      lines: linesToSend,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    error?: string;
    matchesSong?: boolean;
    offsetDeltaSec?: number;
    summary?: string;
    usage?: { totalTokens?: number };
  } | null;

  if (!res.ok || !data) {
    throw new Error(data?.error || `Gemini fast sync failed (HTTP ${res.status}).`);
  }

  const matchesSong = data.matchesSong !== false;
  const rawDeltaMs = Math.round(((data.offsetDeltaSec ?? 0) * 1000) / 50) * 50;
  const nextOffsetMs = matchesSong
    ? Math.max(-30_000, Math.min(30_000, (lyric.offsetMs || 0) + rawDeltaMs))
    : lyric.offsetMs || 0;

  const updatedLyric: LyricRecord = {
    ...lyric,
    offsetMs: nextOffsetMs,
    updatedAt: Date.now(),
  };

  if (matchesSong && Math.abs(rawDeltaMs) < 250) {
    await markTrackGeminiChecked(track.id, lyric);
  } else if (matchesSong) {
    await markTrackGeminiChecked(track.id, updatedLyric);
  }

  return {
    alignedLyric: updatedLyric,
    matchesSong,
    summary:
      data.summary ||
      (!matchesSong
        ? 'Lyrics do not appear to match this song.'
        : Math.abs(rawDeltaMs) < 250
          ? 'Already synced accurately.'
          : `Shifted offset by ${rawDeltaMs > 0 ? '+' : ''}${(rawDeltaMs / 1000).toFixed(2)}s.`),
    alignedLineCount: matchesSong ? timedLines.length : 0,
    offsetDeltaMs: rawDeltaMs,
    tokensUsed: data.usage?.totalTokens,
    lineChanges: [],
  };
}

interface RawChunkLine {
  id: string;
  index: number;
  text: string;
  startTime: number;
  endTime: number;
}

export async function alignLyricsWithGemini(
  track: TrackRecord,
  lyric: LyricRecord,
  blob: Blob,
  onProgress?: (label: string) => void
): Promise<GeminiAlignmentResult> {
  const inputEntries = lyric.lines
    .map((line, origIdx) => ({ line, origIdx }))
    .filter((entry) => entry.line.text.trim().length > 0);

  if (inputEntries.length === 0) {
    throw new Error('This lyric record has no text lines to align.');
  }

  const inputLines = inputEntries.map((entry) => ({
    id: entry.line.id,
    text: entry.line.text.trim(),
  }));

  const chunks = await prepareFullAudioChunks(blob, track, lyric, onProgress);
  const merged = new Map<number, { line: RawChunkLine; edgeMargin: number }>();
  const summaries: string[] = [];
  let matchesSong = true;
  let totalTokensUsed = 0;
  let hasTokenCount = false;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (chunks.length > 1) {
      onProgress?.(`Aligning part ${i + 1} of ${chunks.length} with Gemini…`);
    } else {
      onProgress?.('Aligning lines with Gemini…');
    }

    const res = await fetch('/api/lyrics/align', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'full',
        audioBase64: chunk.audioBase64,
        mimeType: chunk.mimeType,
        chunkOffsetSec: chunk.chunkOffsetSec,
        chunkDurationSec: chunk.chunkDurationSec,
        trackDurationSec: chunk.trackDurationSec || track.duration,
        lines: inputLines,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      error?: string;
      matchesSong?: boolean;
      summary?: string;
      lines?: RawChunkLine[];
      usage?: { totalTokens?: number };
    } | null;

    if (!res.ok || !data || !Array.isArray(data.lines)) {
      throw new Error(data?.error || `Gemini alignment failed (HTTP ${res.status}).`);
    }

    if (typeof data.usage?.totalTokens === 'number') {
      totalTokensUsed += data.usage.totalTokens;
      hasTokenCount = true;
    }

    if (data.matchesSong === false) {
      matchesSong = false;
    }
    if (data.summary && data.summary.trim()) {
      summaries.push(data.summary.trim());
    }

    const chunkStart = chunk.chunkOffsetSec;
    const chunkEnd = chunk.chunkOffsetSec + (chunk.chunkDurationSec || track.duration || 0);
    for (const item of data.lines) {
      const mid = (item.startTime + item.endTime) / 2;
      const edgeMargin = Math.min(mid - chunkStart, chunkEnd - mid);
      const existing = merged.get(item.index);
      if (!existing || edgeMargin > existing.edgeMargin) {
        merged.set(item.index, { line: item, edgeMargin });
      }
    }
  }

  const lineChanges: LineFixChange[] = [];
  let prevStart = -0.05;
  const maxDur = track.duration > 0 ? track.duration : Number.POSITIVE_INFINITY;

  const nextLines: LyricLine[] = lyric.lines.map((orig) => ({ ...orig }));

  for (let idx = 0; idx < inputEntries.length; idx++) {
    const picked = merged.get(idx)?.line;
    if (!picked) continue;

    const origIdx = inputEntries[idx].origIdx;
    const orig = lyric.lines[origIdx];
    const oldStart = Math.max(0, orig.startTime + (lyric.offsetMs || 0) / 1000);
    const oldEnd = Math.max(oldStart + 0.15, orig.endTime + (lyric.offsetMs || 0) / 1000);
    let newStart = Math.max(prevStart + 0.05, Math.min(maxDur - 0.15, picked.startTime));
    newStart = Math.round(newStart * 1000) / 1000;
    const newEnd =
      Math.round(Math.max(newStart + 0.15, Math.min(maxDur, picked.endTime)) * 1000) / 1000;
    prevStart = newStart;

    let words = orig.words;
    if (orig.words && orig.words.length > 0) {
      const oldSpan = Math.max(0.15, orig.endTime - orig.startTime);
      const newSpan = Math.max(0.15, newEnd - newStart);
      words = orig.words.map((w) => {
        const wsRatio = Math.max(0, Math.min(1, (w.startTime - orig.startTime) / oldSpan));
        const weRatio = Math.max(wsRatio, Math.min(1, (w.endTime - orig.startTime) / oldSpan));
        const ws = Math.round((newStart + wsRatio * newSpan) * 1000) / 1000;
        const we = Math.round(Math.max(ws + 0.04, newStart + weRatio * newSpan) * 1000) / 1000;
        return { ...w, startTime: ws, endTime: we };
      });
    }

    nextLines[origIdx] = {
      ...orig,
      startTime: newStart,
      endTime: newEnd,
      ...(words ? { words } : {}),
    };

    const shiftMs = Math.round((newStart - oldStart) * 1000);
    if (Math.abs(shiftMs) >= 50 || lyric.syncMode === 'plain') {
      lineChanges.push({
        lineId: orig.id,
        index: origIdx,
        text: orig.text,
        oldStartSec: oldStart,
        newStartSec: newStart,
        oldEndSec: oldEnd,
        newEndSec: newEnd,
        shiftMs,
      });
    }
  }

  const alignedLineCount = merged.size;
  const hasWordTiming = nextLines.some((l) => Array.isArray(l.words) && l.words.length > 0);
  const summary =
    summaries[0] ||
    (alignedLineCount > 0
      ? `Aligned ${alignedLineCount} lines using Gemini.`
      : 'Gemini did not find matching sung lines in this audio.');

  const alignedLyric: LyricRecord = {
    ...lyric,
    syncMode: alignedLineCount > 0 ? (hasWordTiming ? 'word' : 'line') : lyric.syncMode,
    offsetMs: 0,
    lines: nextLines,
    updatedAt: Date.now(),
  };

  if (matchesSong && alignedLineCount > 0) {
    await markTrackGeminiChecked(track.id, alignedLyric);
  }

  return {
    alignedLyric,
    matchesSong,
    summary,
    alignedLineCount,
    tokensUsed: hasTokenCount ? totalTokensUsed : undefined,
    lineChanges,
  };
}
