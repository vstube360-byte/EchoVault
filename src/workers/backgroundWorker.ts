/// <reference lib="webworker" />
import { saveBeatAnimation, saveLyric, updateTrack } from '../db/vaultDb';
import type { BeatAnimationTrack, LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import { bakePcmToBeatAnimation } from '../utils/audioVisualizer';
import { fetchOnlineLyricsForTrack } from '../utils/onlineLyrics';

type WorkerRequest =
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
      rateLimited?: boolean;
      retryAfterMs?: number;
      error?: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'bake-wave') {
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
      await saveBeatAnimation(anim);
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
    const { track, preferredSource, sourceOnly, preferWordLyrics } = msg;
    const fallbackSourceId: LyricsSourceId = preferredSource ?? 'lrclib';
    try {
      let result: Awaited<ReturnType<typeof fetchOnlineLyricsForTrack>> | null = null;
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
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
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1200));
          }
        }
      }

      if (!result) {
        throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch online lyrics.');
      }

      let updatedTrack: TrackRecord | null = null;
      if (result.recognized) {
        const isUnknownArtist =
          !track.artist || /^unknown(\s+artist)?$/i.test(track.artist.trim());
        const isGenericAlbum =
          !track.album || /^local\s*import$/i.test(track.album.trim());
        const resolvedArt = track.artworkUrl || result.recognized.artworkUrl;

        const candidate: TrackRecord = {
          ...track,
          title:
            isUnknownArtist && result.recognized.title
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
          await updateTrack(candidate);
          updatedTrack = candidate;
        }
      }

      if (result.found && result.lyric) {
        await saveLyric(result.lyric);
      }

      const response: WorkerResponse = {
        id: msg.id,
        type: 'fetch-lyrics-result',
        ok: true,
        found: Boolean(result.found && result.lyric),
        lyric: result.lyric,
        updatedTrack,
        source: result.source,
        sourceId: result.sourceId,
        triedSources: result.triedSources,
        instrumental: result.instrumental,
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
