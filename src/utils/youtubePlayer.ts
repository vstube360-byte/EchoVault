export interface YouTubePlayerCallbacks {
  onPlaying?: () => void;
  onPaused?: () => void;
  onEnded?: () => void;
  onDuration?: (durationSec: number) => void;
  onError?: (code: number) => void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  loadVideoById: (videoId: string) => void;
  cueVideoById: (videoId: string) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      width?: number | string;
      height?: number | string;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { target: YTPlayerInstance; data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let activePlayer: YTPlayerInstance | null = null;
let playerReady = false;
let playbackActive = false;
let desiredVolume = 1;
let desiredMuted = false;
let lastKnownTime = 0;
let lastKnownPerf = 0;
let currentlyPlaying = false;
let apiPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeIframeAPI(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube API unavailable outside browser'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (apiPromise) {
    return apiPromise;
  }
  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        reject(new Error('YouTube IFrame API failed to initialize'));
      }
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        apiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API script'));
      };
      document.head.appendChild(script);
    }
  });
  return apiPromise;
}

export function registerYouTubePlayer(player: YTPlayerInstance | null): void {
  activePlayer = player;
  playerReady = Boolean(player);
  if (player) {
    applyVolumeToPlayer(player);
  } else {
    currentlyPlaying = false;
    lastKnownTime = 0;
    lastKnownPerf = 0;
  }
}

export function setYouTubePlaybackActive(active: boolean): void {
  playbackActive = active;
  if (!active) {
    currentlyPlaying = false;
    lastKnownTime = 0;
    lastKnownPerf = 0;
  }
}

export function isYouTubePlaybackActive(): boolean {
  return playbackActive;
}

export function isYouTubePlaying(): boolean {
  if (!activePlayer || !playerReady) return false;
  try {
    return activePlayer.getPlayerState() === 1;
  } catch {
    return currentlyPlaying;
  }
}

export function setYouTubeStateSnapshot(playing: boolean, currentTime?: number): void {
  currentlyPlaying = playing;
  if (typeof currentTime === 'number' && Number.isFinite(currentTime)) {
    lastKnownTime = Math.max(0, currentTime);
    lastKnownPerf = performance.now();
  }
}

export function getYouTubeTimeSnapshot(): number {
  if (!activePlayer || !playerReady) {
    return lastKnownTime;
  }
  try {
    const t = activePlayer.getCurrentTime();
    if (Number.isFinite(t) && t >= 0) {
      const now = performance.now();
      if (Math.abs(t - lastKnownTime) > 0.005) {
        lastKnownTime = t;
        lastKnownPerf = now;
      } else if (currentlyPlaying && lastKnownPerf > 0) {
        const extra = Math.min(0.25, Math.max(0, (now - lastKnownPerf) / 1000));
        return lastKnownTime + extra;
      }
      return t;
    }
  } catch {
    // Fallback to cached snapshot
  }
  return lastKnownTime;
}

export function playYouTubeVideo(): void {
  if (!activePlayer || !playerReady) return;
  try {
    activePlayer.playVideo();
  } catch {
    // Ignore transient iframe errors
  }
}

export function pauseYouTubeVideo(): void {
  if (!activePlayer || !playerReady) return;
  try {
    activePlayer.pauseVideo();
    currentlyPlaying = false;
  } catch {
    // Ignore transient iframe errors
  }
}

export function stopYouTubeVideo(): void {
  if (!activePlayer || !playerReady) return;
  try {
    activePlayer.stopVideo();
    currentlyPlaying = false;
    lastKnownTime = 0;
  } catch {
    // Ignore transient iframe errors
  }
}

export function seekYouTubeVideo(seconds: number): void {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  lastKnownTime = clamped;
  lastKnownPerf = performance.now();
  if (!activePlayer || !playerReady) return;
  try {
    activePlayer.seekTo(clamped, true);
  } catch {
    // Ignore transient iframe errors
  }
}

function applyVolumeToPlayer(player: YTPlayerInstance): void {
  try {
    const pct = Math.max(0, Math.min(100, Math.round(desiredVolume * 100)));
    player.setVolume(pct);
    if (desiredMuted || pct === 0) {
      player.mute();
    } else {
      player.unMute();
    }
  } catch {
    // Ignore transient iframe errors
  }
}

export function setYouTubeVolume(volume: number, muted: boolean): void {
  desiredVolume = Number.isFinite(volume) ? volume : 1;
  desiredMuted = muted;
  if (activePlayer && playerReady) {
    applyVolumeToPlayer(activePlayer);
  }
}

export type { YTPlayerInstance };
