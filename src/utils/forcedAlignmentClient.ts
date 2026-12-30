import type { LyricLine, LyricRecord, TrackRecord } from '../types/music';

export interface ForcedAlignmentStatus {
  configured: boolean;
  engine: string;
  supportsWordTimestamps: boolean;
  supportsVocalSeparation: boolean;
}

export interface ForcedAlignmentResponse {
  alignedLyric: LyricRecord;
  engine: string;
  vocalSeparated: boolean;
  alignedLineCount: number;
}

const MAX_CLIENT_AUDIO_BYTES = 24 * 1024 * 1024;

export async function fetchForcedAlignmentStatus(): Promise<ForcedAlignmentStatus> {
  try {
    const res = await fetch('/api/lyrics/align/status');
    if (!res.ok) {
      return {
        configured: false,
        engine: 'Demucs + stable-ts / WhisperX',
        supportsWordTimestamps: true,
        supportsVocalSeparation: true,
      };
    }
    return (await res.json()) as ForcedAlignmentStatus;
  } catch {
    return {
      configured: false,
      engine: 'Demucs + stable-ts / WhisperX',
      supportsWordTimestamps: true,
      supportsVocalSeparation: true,
    };
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio file for forced alignment.'));
    reader.readAsDataURL(blob);
  });
}

export async function runForcedAlignmentForTrack(
  track: TrackRecord,
  lyric: LyricRecord,
  blob: Blob
): Promise<ForcedAlignmentResponse> {
  if (blob.size > MAX_CLIENT_AUDIO_BYTES) {
    throw new Error('Audio file exceeds the 24 MB upload limit for forced alignment.');
  }

  const inputLines = lyric.lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => ({ id: l.id, text: l.text.trim() }));
  if (inputLines.length === 0) {
    throw new Error('This lyric record has no text lines to align.');
  }

  const audioBase64 = await blobToBase64(blob);
  const res = await fetch('/api/lyrics/align', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
      fileName: track.fileName || `${track.title}.${track.format.toLowerCase()}`,
      mimeType: track.mimeType || blob.type || 'audio/mpeg',
      lines: inputLines,
    }),
  });

  const data = (await res.json().catch(() => null)) as {
    configured?: boolean;
    error?: string;
    engine?: string;
    vocalSeparated?: boolean;
    lines?: Array<{
      id: string;
      text: string;
      startTime: number;
      endTime: number;
      words?: Array<{ text: string; startTime: number; endTime: number }>;
    }>;
  } | null;

  if (!res.ok || !data || !Array.isArray(data.lines)) {
    throw new Error(data?.error || `Forced alignment failed (HTTP ${res.status}).`);
  }

  const byId = new Map(data.lines.map((l) => [l.id, l]));
  const hasWords = data.lines.some((l) => Array.isArray(l.words) && l.words.length > 0);
  let alignedLineCount = 0;

  const nextLines: LyricLine[] = lyric.lines.map((orig) => {
    const matched = byId.get(orig.id);
    if (!matched) return orig;
    alignedLineCount++;
    return {
      ...orig,
      startTime: matched.startTime,
      endTime: matched.endTime,
      ...(Array.isArray(matched.words) && matched.words.length > 0
        ? {
            words: matched.words.map((w) => ({
              text: w.text,
              startTime: w.startTime,
              endTime: w.endTime,
            })),
          }
        : {}),
    };
  });

  return {
    alignedLyric: {
      ...lyric,
      syncMode: hasWords ? 'word' : 'line',
      offsetMs: 0,
      lines: nextLines,
      updatedAt: Date.now(),
    },
    engine: data.engine || 'Demucs + stable-ts',
    vocalSeparated: Boolean(data.vocalSeparated),
    alignedLineCount,
  };
}
