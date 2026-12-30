import type { TrackRecord } from '../types/music';
import { formatTrackName } from './trackNameFormatter';
import type { LyricsCandidate } from './onlineLyrics';

export interface RenamedTrackResult {
  title: string;
  artist: string;
  usedGemini: boolean;
  changed: boolean;
}

export interface PickedLyricResult {
  index: number;
  candidate: LyricsCandidate;
  reason: string;
  usedGemini: boolean;
  totalTokens?: number;
}

const RENAME_BATCH_SIZE = 25;

export async function fetchGeminiStatus(): Promise<{ configured: boolean; model: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { configured: false, model: 'gemini-helium' };
  }
  try {
    const res = await fetch('/api/gemini/status');
    if (!res.ok) return { configured: false, model: 'gemini-helium' };
    return (await res.json()) as { configured: boolean; model: string };
  } catch {
    return { configured: false, model: 'gemini-helium' };
  }
}

/**
 * Auto-renames one or many tracks using Gemini (batched 25 songs per call to minimize tokens).
 * Falls back cleanly to the offline `formatTrackName()` formatter if offline, unconfigured, or on error.
 */
export async function renameTracksWithGemini(
  tracks: Array<{ title: string; artist: string; fileName?: string }>
): Promise<{ results: RenamedTrackResult[]; usedGemini: boolean; totalTokens: number }> {
  if (tracks.length === 0) {
    return { results: [], usedGemini: false, totalTokens: 0 };
  }

  // Always prepare offline fallback results first so renaming never fails.
  const out: RenamedTrackResult[] = tracks.map((t) => {
    const offline = formatTrackName({ title: t.title, artist: t.artist, fileName: t.fileName });
    return {
      title: offline.title,
      artist: offline.artist,
      usedGemini: false,
      changed: offline.changed,
    };
  });

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { results: out, usedGemini: false, totalTokens: 0 };
  }

  let anyGemini = false;
  let totalTokens = 0;

  for (let start = 0; start < tracks.length; start += RENAME_BATCH_SIZE) {
    const slice = tracks.slice(start, start + RENAME_BATCH_SIZE);
    try {
      const res = await fetch('/api/gemini/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tracks: slice.map((t) => ({
            title: t.title,
            artist: t.artist,
            fileName: t.fileName || '',
          })),
        }),
      });
      if (!res.ok) {
        if (res.status === 503) break; // Gemini key not configured; stop trying further batches
        continue;
      }
      const data = (await res.json().catch(() => null)) as {
        results?: Array<{ index: number; title: string; artist: string }>;
        totalTokens?: number;
      } | null;

      if (!data || !Array.isArray(data.results)) continue;
      anyGemini = true;
      if (typeof data.totalTokens === 'number') {
        totalTokens += data.totalTokens;
      }

      for (const item of data.results) {
        const globalIdx = start + item.index;
        const orig = tracks[globalIdx];
        if (!orig || !item.title?.trim()) continue;
        const nextTitle = item.title.trim();
        const nextArtist = (item.artist || orig.artist || 'Unknown Artist').trim();
        out[globalIdx] = {
          title: nextTitle,
          artist: nextArtist,
          usedGemini: true,
          changed: nextTitle !== orig.title || nextArtist !== orig.artist,
        };
      }
    } catch {
      // Keep offline fallback result for this batch
    }
  }

  return { results: out, usedGemini: anyGemini, totalTokens };
}

function normalizeMetaText(value?: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function metaTokenSimilarity(expected?: string, actual?: string): number {
  const normExp = normalizeMetaText(expected);
  const normAct = normalizeMetaText(actual);
  if (!normExp || !normAct) return 0;
  if (normExp === normAct) return 1;
  if (normAct.includes(normExp) || normExp.includes(normAct)) return 0.78;
  const expSet = new Set(normExp.split(' ').filter((w) => w.length >= 2));
  const actSet = new Set(normAct.split(' ').filter((w) => w.length >= 2));
  if (expSet.size === 0 || actSet.size === 0) return 0;
  let shared = 0;
  for (const w of expSet) {
    if (actSet.has(w)) shared++;
  }
  return shared / Math.max(expSet.size, actSet.size);
}

function pickLocalFallbackIndex(
  track: TrackRecord,
  candidates: LyricsCandidate[],
  blockWordLyrics = false
): number {
  const hasRealArtist = Boolean(track.artist && !/^unknown(\s+artist)?$/i.test(track.artist.trim()));
  const hasRealAlbum = Boolean(track.album && !/^unknown(\s+album)?$/i.test(track.album.trim()));

  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let score = blockWordLyrics
      ? c.syncMode === 'line'
        ? 1000
        : c.syncMode === 'plain'
          ? 500
          : 200
      : c.syncMode === 'word'
        ? 1000
        : c.syncMode === 'line'
          ? 500
          : 100;

    if (track.title) {
      const titleSim = metaTokenSimilarity(track.title, c.title);
      score += titleSim * 220;
      if (titleSim === 0) score -= 180;
    }
    if (hasRealArtist && c.artist) {
      const artistSim = metaTokenSimilarity(track.artist, c.artist);
      score += artistSim * 180;
      if (artistSim === 0) score -= 120;
    }
    if (hasRealAlbum && c.album) {
      score += metaTokenSimilarity(track.album, c.album) * 80;
    }

    if (track.duration > 0 && c.duration && c.duration > 0) {
      const diff = Math.abs(c.duration - track.duration);
      score -= Math.min(480, diff * 14);
      if (diff <= 2) score += 60;
    }
    const lineCount = estimateCandidateLineCount(c);
    score += Math.min(45, lineCount * 0.5);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function estimateCandidateLineCount(c: LyricsCandidate): number {
  const raw = c.wordSyncedLyrics || c.syncedLyrics || c.plainLyrics || '';
  if (!raw) return c.previewLines?.length || 0;
  return raw.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
}

/**
 * Compares all available lyric candidates with Gemini (metadata only — ultra low token!)
 * and picks the best matching version, strongly preferring word-synced lyrics.
 * Falls back cleanly to a local word-first ranker if offline or Gemini is unavailable.
 */
export async function pickBestLyricCandidateWithGemini(
  track: TrackRecord,
  candidates: LyricsCandidate[],
  options?: { blockWordLyrics?: boolean }
): Promise<PickedLyricResult | null> {
  const blockWordLyrics = Boolean(options?.blockWordLyrics);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) {
    return {
      index: 0,
      candidate: candidates[0],
      reason: 'Only available version',
      usedGemini: false,
    };
  }

  const fallbackIdx = pickLocalFallbackIndex(track, candidates, blockWordLyrics);
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      index: fallbackIdx,
      candidate: candidates[fallbackIdx],
      reason:
        !blockWordLyrics && candidates[fallbackIdx].syncMode === 'word'
          ? 'Offline pick: word-synced match'
          : 'Offline pick: closest match',
      usedGemini: false,
    };
  }

  try {
    const res = await fetch('/api/gemini/pick-lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        blockWordLyrics,
        track: {
          title: track.title,
          artist: track.artist,
          album: track.album,
          year: track.year,
          genre: track.genre,
          duration: track.duration,
          fileName: track.fileName,
        },
        candidates: candidates.slice(0, 40).map((c) => ({
          sourceId: c.sourceId,
          title: c.title,
          artist: c.artist,
          album: c.album,
          duration: c.duration,
          syncMode: c.syncMode,
          lineCount: estimateCandidateLineCount(c),
          preview: (c.previewLines || []).slice(0, 2).join(' / '),
        })),
      }),
    });

    if (!res.ok) {
      return {
        index: fallbackIdx,
        candidate: candidates[fallbackIdx],
        reason:
          !blockWordLyrics && candidates[fallbackIdx].syncMode === 'word'
            ? 'Best word-synced match'
            : 'Closest matching version',
        usedGemini: false,
      };
    }

    const data = (await res.json().catch(() => null)) as {
      bestIndex?: number;
      reason?: string;
      usedGemini?: boolean;
      totalTokens?: number;
    } | null;

    const idx =
      data &&
      typeof data.bestIndex === 'number' &&
      Number.isInteger(data.bestIndex) &&
      data.bestIndex >= 0 &&
      data.bestIndex < candidates.length
        ? data.bestIndex
        : fallbackIdx;

    return {
      index: idx,
      candidate: candidates[idx],
      reason:
        data?.reason ||
        (!blockWordLyrics && candidates[idx].syncMode === 'word'
          ? 'Best word-synced match'
          : 'Best matching version'),
      usedGemini: Boolean(data?.usedGemini),
      totalTokens: data?.totalTokens,
    };
  } catch {
    return {
      index: fallbackIdx,
      candidate: candidates[fallbackIdx],
      reason:
        !blockWordLyrics && candidates[fallbackIdx].syncMode === 'word'
          ? 'Best word-synced match'
          : 'Closest matching version',
      usedGemini: false,
    };
  }
}
