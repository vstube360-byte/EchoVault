import { useSyncExternalStore } from 'react';
import type { LyricsSyncStatus } from '../components/LyricsQueueBar';
import type { WavePreloadStatus } from '../components/WaveQueueBar';

// ---------------------------------------------------------------------------
// 1. Isolated Playback Time Store (prevents root <App> re-renders 4x/sec)
// ---------------------------------------------------------------------------
let currentPlaybackTime = 0;
const timeListeners = new Set<() => void>();

export function setPlaybackTimeStore(time: number): void {
  if (Math.abs(time - currentPlaybackTime) < 0.04) return;
  currentPlaybackTime = time;
  for (const fn of timeListeners) fn();
}

export function resetPlaybackTimeStore(time = 0): void {
  currentPlaybackTime = time;
  for (const fn of timeListeners) fn();
}

export function getPlaybackTimeSnapshot(): number {
  return currentPlaybackTime;
}

export function subscribePlaybackTime(cb: () => void): () => void {
  timeListeners.add(cb);
  return () => {
    timeListeners.delete(cb);
  };
}

export function usePlaybackTime(): number {
  return useSyncExternalStore(
    (cb) => {
      timeListeners.add(cb);
      return () => timeListeners.delete(cb);
    },
    getPlaybackTimeSnapshot,
    getPlaybackTimeSnapshot
  );
}

// ---------------------------------------------------------------------------
// 2. iOS UITrackingRunLoop-style UI Priority Interaction Gate
// ---------------------------------------------------------------------------
let uiBusyUntil = 0;

/**
 * Marks active UI interaction (scrolling, touch drag, scrubbing).
 * Background preloaders pause starting new heavy decode/network tasks until UI settles (~360ms).
 */
export function markUiInteraction(holdMs = 360): void {
  const target = performance.now() + holdMs;
  if (target > uiBusyUntil) {
    uiBusyUntil = target;
  }
}

export async function waitForUiIdle(): Promise<void> {
  while (performance.now() < uiBusyUntil) {
    const waitMs = Math.max(24, Math.min(200, uiBusyUntil - performance.now()));
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

// ---------------------------------------------------------------------------
// 3. Isolated Background Lyrics & Wave Preload Queue Stores
// ---------------------------------------------------------------------------
export interface LyricsQueueState {
  statusMap: Record<string, LyricsSyncStatus>;
  activeTrackId: string | null;
  activeTrackIds: string[];
  rateLimitedUntil: number | null;
  isSyncing: boolean;
  isPaused: boolean;
}

let lyricsQueueState: LyricsQueueState = {
  statusMap: {},
  activeTrackId: null,
  activeTrackIds: [],
  rateLimitedUntil: null,
  isSyncing: false,
  isPaused: false,
};
const lyricsQueueListeners = new Set<() => void>();

export function updateLyricsQueueState(
  updater: Partial<LyricsQueueState> | ((prev: LyricsQueueState) => LyricsQueueState)
): void {
  lyricsQueueState =
    typeof updater === 'function'
      ? updater(lyricsQueueState)
      : { ...lyricsQueueState, ...updater };
  for (const fn of lyricsQueueListeners) fn();
}

export function getLyricsQueueSnapshot(): LyricsQueueState {
  return lyricsQueueState;
}

export function useLyricsQueueStore(): LyricsQueueState {
  return useSyncExternalStore(
    (cb) => {
      lyricsQueueListeners.add(cb);
      return () => lyricsQueueListeners.delete(cb);
    },
    getLyricsQueueSnapshot,
    getLyricsQueueSnapshot
  );
}

export interface WaveQueueState {
  statusMap: Record<string, WavePreloadStatus>;
  readyIds: Record<string, boolean>;
  activeTrackId: string | null;
  isPreloading: boolean;
  isPaused: boolean;
}

let waveQueueState: WaveQueueState = {
  statusMap: {},
  readyIds: {},
  activeTrackId: null,
  isPreloading: false,
  isPaused: false,
};
const waveQueueListeners = new Set<() => void>();

export function updateWaveQueueState(
  updater: Partial<WaveQueueState> | ((prev: WaveQueueState) => WaveQueueState)
): void {
  waveQueueState =
    typeof updater === 'function'
      ? updater(waveQueueState)
      : { ...waveQueueState, ...updater };
  for (const fn of waveQueueListeners) fn();
}

export function getWaveQueueSnapshot(): WaveQueueState {
  return waveQueueState;
}

export function useWaveQueueStore(): WaveQueueState {
  return useSyncExternalStore(
    (cb) => {
      waveQueueListeners.add(cb);
      return () => waveQueueListeners.delete(cb);
    },
    getWaveQueueSnapshot,
    getWaveQueueSnapshot
  );
}

export type ArtworkQueueStatus = 'pending' | 'downloading' | 'saved' | 'not_found';

export interface ArtworkQueueState {
  statusMap: Record<string, ArtworkQueueStatus>;
  savedIds: Record<string, boolean>;
  activeTrackIds: string[];
  hasStarted: boolean;
  isDownloading: boolean;
  isPaused: boolean;
}

let artworkQueueState: ArtworkQueueState = {
  statusMap: {},
  savedIds: {},
  activeTrackIds: [],
  hasStarted: false,
  isDownloading: false,
  isPaused: false,
};
const artworkQueueListeners = new Set<() => void>();

export function updateArtworkQueueState(
  updater: Partial<ArtworkQueueState> | ((prev: ArtworkQueueState) => ArtworkQueueState)
): void {
  artworkQueueState =
    typeof updater === 'function'
      ? updater(artworkQueueState)
      : { ...artworkQueueState, ...updater };
  for (const fn of artworkQueueListeners) fn();
}

export function getArtworkQueueSnapshot(): ArtworkQueueState {
  return artworkQueueState;
}

export function useArtworkQueueStore(): ArtworkQueueState {
  return useSyncExternalStore(
    (cb) => {
      artworkQueueListeners.add(cb);
      return () => artworkQueueListeners.delete(cb);
    },
    getArtworkQueueSnapshot,
    getArtworkQueueSnapshot
  );
}

