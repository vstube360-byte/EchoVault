/// <reference lib="webworker" />
import {
  saveBeatAnimationIfTrackExists,
  saveLyricIfTrackExists,
  updateTrackIfExists,
} from '../db/vaultDb';
import type { BeatAnimationTrack, LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { bakePcmToBeatAnimation } from '../utils/audioVisualizer';
import { fetchOnlineLyricsForTrack } from '../utils/onlineLyrics';

type WorkerRequest =
  | {
      type: 'cancel-tracks';
      trackIds: string[];
    }
  | {
      id: number;
      type: 'bake-wave';
      trackId: string;
      ch0Buffer: ArrayBuffer;
      ch1Buffer: ArrayBuffer | null;
      sampleRate: number;
      duration: number;
    }
  | {
      id: number;
      type: 'fetch-lyrics';
      track: TrackRecord;
      preferredSource?: LyricsSourceId;
      sourceOnly?: boolean;
      preferWordLyrics?: boolean;
      existingSyncMode?: 'word' | 'line' | 'plain';
    };

export type WorkerResponse =
  | {
      id: number;
      type: 'bake-wave-result';
      ok: boolean;
      anim?: BeatAnimationTrack;
      error?: string;
    }
  | {
      id: number;
      type: 'fetch-lyrics-result';
      ok: boolean;
      found: boolean;
      lyric: LyricRecord | null;
      updatedTrack: TrackRecord | null;
      source: string;
      sourceId: LyricsSourceId;
      triedSources: LyricsSourceId[];
      instrumental: boolean;
      upgraded?: boolean;
      rateLimited?: boolean;
      retryAfterMs?: number;
      error?: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const cancelledTrackIds = new Set<string>();

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'cancel-tracks') {
    for (const id of msg.trackIds) {
      cancelledTrackIds.add(id);
    }
    return;
  }

  if (msg.type === 'bake-wave') {
    cancelledTrackIds.delete(msg.trackId);
    try {
      const ch0 = new Float32Array(msg.ch0Buffer);
      const ch1 = msg.ch1Buffer ? new Float32Array(msg.ch1Buffer) : null;
      const anim = bakePcmToBeatAnimation(
        msg.trackId,
        ch0,
        ch1,
        msg.sampleRate,
        msg.duration
      );
      if (cancelledTrackIds.has(msg.trackId)) {
        ctx.postMessage({
          id: msg.id,
          type: 'bake-wave-result',
          ok: false,
          error: 'Cancelled because track was deleted.',
        } satisfies WorkerResponse);
        return;
      }
      const saved = await saveBeatAnimationIfTrackExists(anim);
      if (!saved) {
        ctx.postMessage({
          id: msg.id,
          type: 'bake-wave-result',
          ok: false,
          error: 'Track no longer exists in storage.',
        } satisfies WorkerResponse);
        return;
      }
      const response: WorkerResponse = {
        id: msg.id,
        type: 'bake-wave-result',
        ok: true,
        anim,
      };
      ctx.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        id: msg.id,
        type: 'bake-wave-result',
        ok: false,
        error: err instanceof Error ? err.message : 'Worker DSP failed.',
      };
      ctx.postMessage(response);
    }
    return;
  }

  if (msg.type === 'fetch-lyrics') {
    const { track, preferredSource, sourceOnly, preferWordLyrics, existingSyncMode } = msg;
    const fallbackSourceId: LyricsSourceId = preferredSource ?? 'lrclib';
    cancelledTrackIds.delete(track.id);
    try {
      let result: Awaited<ReturnType<typeof fetchOnlineLyricsForTrack>> | null = null;
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (cancelledTrackIds.has(track.id)) {
          throw new Error('Cancelled because track was deleted.');
        }
        try {
          result = await fetchOnlineLyricsForTrack(track, {
            preferredSource: fallbackSourceId,
            sourceOnly: Boolean(sourceOnly),
            preferWordLyrics,
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const msgText = err instanceof Error ? err.message : String(err ?? '');
          const isRateLimitErr = /\b429\b|rate[\s-]?limit/i.test(msgText);
          if (isRateLimitErr || attempt >= 2) {
            break;
          }
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      if (!result) {
        throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch online lyrics.');
      }

      if (cancelledTrackIds.has(track.id)) {
        throw new Error('Cancelled because track was deleted.');
      }

      let updatedTrack: TrackRecord | null = null;
      if (result.recognized) {
        const isUnknownArtist =
          !track.artist || /^unknown(\s+artist)?$/i.test(track.artist.trim());
        const isGenericAlbum =
          !track.album || /^local\s*import$/i.test(track.album.trim());
        const rawBaseName = (track.fileName || '').replace(/\.[^/.]+$/, '').trim().toLowerCase();
        const normTitle = (track.title || '').trim().toLowerCase();
        const isDefaultTitle =
          !normTitle ||
          /^untitled/i.test(normTitle) ||
          (rawBaseName.length > 0 && normTitle === rawBaseName);
        const resolvedArt = track.artworkUrl || result.recognized.artworkUrl;

        const candidate: TrackRecord = {
          ...track,
          title:
            isUnknownArtist && isDefaultTitle && result.recognized.title
              ? result.recognized.title
              : track.title,
          artist:
            isUnknownArtist &&
            result.recognized.artist &&
            !/^unknown/i.test(result.recognized.artist)
              ? result.recognized.artist
              : track.artist,
          album:
            isGenericAlbum && result.recognized.album
              ? result.recognized.album
              : track.album,
          artworkUrl: resolvedArt,
          artworkBytes:
            !track.artworkBytes && resolvedArt?.startsWith('data:')
              ? new Blob([resolvedArt]).size
              : track.artworkBytes,
        };

        if (
          candidate.title !== track.title ||
          candidate.artist !== track.artist ||
          candidate.album !== track.album ||
          candidate.artworkUrl !== track.artworkUrl
        ) {
          const didSaveTrack = await updateTrackIfExists(candidate);
          if (didSaveTrack) {
            updatedTrack = candidate;
          }
        }
      }

      const syncRank = (mode?: string) =>
        mode === 'word' ? 3 : mode === 'line' ? 2 : mode === 'plain' ? 1 : 0;
      const shouldSave =
        !cancelledTrackIds.has(track.id) &&
        Boolean(result.found && result.lyric) &&
        (!existingSyncMode || syncRank(result.lyric?.syncMode) > syncRank(existingSyncMode));

      let savedLyric = false;
      if (shouldSave && result.lyric) {
        savedLyric = await saveLyricIfTrackExists(result.lyric);
      }

      const response: WorkerResponse = {
        id: msg.id,
        type: 'fetch-lyrics-result',
        ok: true,
        found: shouldSave && savedLyric,
        lyric: shouldSave && savedLyric ? result.lyric : null,
        updatedTrack,
        source: result.source,
        sourceId: result.sourceId,
        triedSources: result.triedSources,
        instrumental: result.instrumental,
        upgraded: Boolean(existingSyncMode && shouldSave),
        rateLimited: result.rateLimited,
        retryAfterMs: result.retryAfterMs,
      };
      ctx.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        id: msg.id,
        type: 'fetch-lyrics-result',
        ok: false,
        found: false,
        lyric: null,
        updatedTrack: null,
        source: 'LRCLIB',
        sourceId: fallbackSourceId,
        triedSources: [fallbackSourceId],
        instrumental: false,
        error: err instanceof Error ? err.message : 'Lyrics worker failed.',
      };
      ctx.postMessage(response);
    }
  }
};
