// Adapted from https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/fetchLyrics.ts
// Provides Spicy Lyrics' caching, stale-fetch cancellation, status tracking, and format conversion
// pipeline on top of EchoVault's multi-source lyrics fetcher (/api/lyrics/fetch + CORS fallback).

import type { LyricRecord, LyricsSourceId, TrackRecord } from '../../../types/music';
import {
  fetchOnlineLyricsForTrack,
  type OnlineLyricsFetchOptions,
  type OnlineLyricsResult,
} from '../../onlineLyrics';
import { echoVaultLyricToSpicy, type LineLyrics, type StaticLyrics, type SyllableLyrics } from './tools';

export interface LyricsFetchFailure {
  uri: string;
  source: string;
  detail?: unknown;
  at: number;
}

export interface LyricsAnswer {
  uri: string;
  from: 'Cache' | 'API';
  source: string;
  sourceId: LyricsSourceId;
  startedAt: number;
  readyAt: number;
  syncMode?: LyricRecord['syncMode'];
}

interface CacheEntry {
  result: OnlineLyricsResult;
  spicy: SyllableLyrics | LineLyrics | StaticLyrics | null;
  expiresAt: number;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (matches Spicy Lyrics default)
const memoryCache = new Map<string, CacheEntry>();
const lastFailures = new Map<string, LyricsFetchFailure>();
let lastAnswer: LyricsAnswer | null = null;
let latestRequestedTrackId: string | null = null;

export function GetLastLyricsFailure(uri: string | undefined): LyricsFetchFailure | null {
  if (!uri) return null;
  return lastFailures.get(uri) ?? null;
}

export function GetLyricsAnsweredFrom(uri: string | undefined): string | null {
  if (!uri || lastAnswer?.uri !== uri) return null;
  return lastAnswer.from;
}

export function GetLyricsAnswer(uri: string | undefined): LyricsAnswer | null {
  if (!uri || lastAnswer?.uri !== uri) return null;
  return lastAnswer;
}

export function ClearSpicyLyricsCache(uri?: string): void {
  if (uri) {
    memoryCache.delete(uri);
    lastFailures.delete(uri);
  } else {
    memoryCache.clear();
    lastFailures.clear();
  }
}

function isStaleFetch(trackId: string): boolean {
  return latestRequestedTrackId !== null && latestRequestedTrackId !== trackId;
}

/**
 * Fetches lyrics using Spicy Lyrics' pipeline semantics (cache -> API -> tools conversion)
 * while delegating actual network lookups to EchoVault's real lyrics providers.
 */
export async function fetchLyrics(
  track: TrackRecord,
  options?: OnlineLyricsFetchOptions & { bypassCache?: boolean }
): Promise<{
  result: OnlineLyricsResult;
  spicy: SyllableLyrics | LineLyrics | StaticLyrics | null;
  stale: boolean;
}> {
  const startedAt = performance.now();
  latestRequestedTrackId = track.id;

  if (!options?.bypassCache) {
    const cached = memoryCache.get(track.id);
    if (cached && cached.expiresAt > Date.now()) {
      lastAnswer = {
        uri: track.id,
        from: 'Cache',
        source: cached.result.source,
        sourceId: cached.result.sourceId,
        startedAt,
        readyAt: performance.now(),
        syncMode: cached.result.lyric?.syncMode,
      };
      return {
        result: cached.result,
        spicy: cached.spicy,
        stale: isStaleFetch(track.id),
      };
    }
  }

  try {
    const result = await fetchOnlineLyricsForTrack(track, options);
    const spicy = result.lyric ? echoVaultLyricToSpicy(result.lyric) : null;

    if (result.found && result.lyric) {
      lastFailures.delete(track.id);
      memoryCache.set(track.id, {
        result,
        spicy,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
    } else {
      lastFailures.set(track.id, {
        uri: track.id,
        source: result.source,
        at: Date.now(),
      });
    }

    lastAnswer = {
      uri: track.id,
      from: 'API',
      source: result.source,
      sourceId: result.sourceId,
      startedAt,
      readyAt: performance.now(),
      syncMode: result.lyric?.syncMode,
    };

    return {
      result,
      spicy,
      stale: isStaleFetch(track.id),
    };
  } catch (err) {
    lastFailures.set(track.id, {
      uri: track.id,
      source: options?.preferredSource ?? 'default',
      detail: err,
      at: Date.now(),
    });
    throw err;
  }
}
