import type { BeatAnimationTrack, LyricRecord, LyricsSourceId, TrackRecord } from '../types/music';
import type { WorkerResponse } from './backgroundWorker';

let workerInstance: Worker | null = null;
let nextRequestId = 1;

const pendingMap = new Map<
  number,
  { trackId: string; resolve: (val: WorkerResponse) => void; reject: (err: Error) => void }
>();

export function cancelWorkerRequestsForTracks(trackIds: string[]): void {
  if (trackIds.length === 0) return;
  const idSet = new Set(trackIds);
  for (const [reqId, entry] of pendingMap.entries()) {
    if (idSet.has(entry.trackId)) {
      pendingMap.delete(reqId);
      entry.reject(new Error('Cancelled because track was deleted.'));
    }
  }
  if (workerInstance) {
    try {
      workerInstance.postMessage({ type: 'cancel-tracks', trackIds });
    } catch {
      // Ignore closed worker errors
    }
  }
}

export function cancelAllWorkerRequests(): void {
  const trackIds = Array.from(new Set(Array.from(pendingMap.values()).map((e) => e.trackId)));
  cancelWorkerRequestsForTracks(trackIds);
}

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const w = new Worker(new URL('./backgroundWorker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pendingMap.get(msg.id);
      if (entry) {
        pendingMap.delete(msg.id);
        entry.resolve(msg);
      }
    };
    w.onerror = () => {
      for (const [id, entry] of pendingMap.entries()) {
        pendingMap.delete(id);
        entry.reject(new Error('Background worker encountered an error.'));
      }
      workerInstance = null;
    };
    workerInstance = w;
    return w;
  } catch {
    return null;
  }
}

export async function runWorkerBakeWave(
  trackId: string,
  ch0Buffer: ArrayBuffer,
  ch1Buffer: ArrayBuffer | null,
  sampleRate: number,
  duration: number
): Promise<BeatAnimationTrack | null> {
  const worker = getWorker();
  if (!worker) return null;

  const id = nextRequestId++;
  const transfer: Transferable[] = [ch0Buffer];
  if (ch1Buffer) transfer.push(ch1Buffer);

  const response = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingMap.set(id, { trackId, resolve, reject });
    worker.postMessage(
      {
        id,
        type: 'bake-wave',
        trackId,
        ch0Buffer,
        ch1Buffer,
        sampleRate,
        duration,
      },
      transfer
    );
  });

  if (response.type !== 'bake-wave-result') return null;
  if (!response.ok || !response.anim) {
    throw new Error(response.error || 'Wave preload failed.');
  }
  return response.anim;
}

export async function runWorkerFetchLyrics(
  track: TrackRecord,
  options?: {
    preferredSource?: LyricsSourceId;
    sourceOnly?: boolean;
    preferWordLyrics?: boolean;
    existingSyncMode?: 'word' | 'line' | 'plain';
  }
): Promise<{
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
}> {
  const worker = getWorker();
  if (!worker) {
    throw new Error('Worker unavailable');
  }

  const id = nextRequestId++;
  const response = await new Promise<WorkerResponse>((resolve, reject) => {
    pendingMap.set(id, { trackId: track.id, resolve, reject });
    worker.postMessage({
      id,
      type: 'fetch-lyrics',
      track,
      preferredSource: options?.preferredSource,
      sourceOnly: options?.sourceOnly,
      preferWordLyrics: options?.preferWordLyrics,
      existingSyncMode: options?.existingSyncMode,
    });
  });

  if (response.type !== 'fetch-lyrics-result') {
    throw new Error('Unexpected worker response.');
  }
  if (!response.ok) {
    throw new Error(response.error || 'Failed to fetch lyrics.');
  }
  return {
    found: response.found,
    lyric: response.lyric,
    updatedTrack: response.updatedTrack,
    source: response.source,
    sourceId: response.sourceId,
    triedSources: response.triedSources,
    instrumental: response.instrumental,
    upgraded: response.upgraded,
    rateLimited: response.rateLimited,
    retryAfterMs: response.retryAfterMs,
  };
}
