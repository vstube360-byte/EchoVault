import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { RepeatMode } from '../types/music';
import { isSoftwareVolumeFadeSupported, isWebAudioEqSupported } from '../utils/platform';

export type CrossfadeSeconds = 0 | 2 | 4 | 6;
export type PlaybackSpeed = 0.5 | 0.75 | 1 | 1.15 | 1.25 | 1.5 | 2;
export type EqPresetId = 'flat' | 'bass' | 'vocal' | 'treble' | 'warm' | 'loudness';
export type SleepTimerMode = null | 15 | 30 | 45 | 60 | 'end-of-track';

export const EQ_PRESETS: Array<{ id: EqPresetId; label: string; gains: [number, number, number, number, number] }> = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0] },
  { id: 'bass', label: 'Bass Boost', gains: [7, 4.5, 0, -0.5, 0] },
  { id: 'vocal', label: 'Vocal', gains: [-2, -1, 4.5, 3, 0.5] },
  { id: 'treble', label: 'Treble', gains: [0, 0, 1, 4, 6] },
  { id: 'warm', label: 'Warm', gains: [3.5, 2, -0.5, -1.5, -2.5] },
  { id: 'loudness', label: 'Loudness', gains: [5, 2, -1, 2.5, 4.5] },
];

const EQ_FREQUENCIES: Array<{ freq: number; type: BiquadFilterType }> = [
  { freq: 60, type: 'lowshelf' },
  { freq: 250, type: 'peaking' },
  { freq: 1000, type: 'peaking' },
  { freq: 4000, type: 'peaking' },
  { freq: 12000, type: 'highshelf' },
];

const EXTRAS_STORAGE_KEY = 'echovault_playback_extras_v1';

interface StoredExtras {
  crossfadeSec?: CrossfadeSeconds;
  playbackSpeed?: PlaybackSpeed;
  eqPreset?: EqPresetId;
}

function loadStoredExtras(): StoredExtras {
  try {
    const raw = localStorage.getItem(EXTRAS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredExtras;
  } catch {
    return {};
  }
}

export function formatSleepCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

interface UsePlaybackExtrasOptions {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  volume: number;
  isMuted: boolean;
  isPlaying: boolean;
  repeatMode: RepeatMode;
  currentTrackId: string | null;
  onPause: () => void;
  showToast: (text: string, tone?: 'info' | 'error') => void;
}

export function usePlaybackExtras({
  audioRef,
  volume,
  isMuted,
  isPlaying,
  repeatMode,
  currentTrackId,
  onPause,
  showToast,
}: UsePlaybackExtrasOptions) {
  const initial = useMemo(() => loadStoredExtras(), []);

  const [crossfadeSec, setCrossfadeSec] = useState<CrossfadeSeconds>(() => {
    const v = initial.crossfadeSec;
    return v === 2 || v === 4 || v === 6 ? v : 0;
  });
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(() => {
    const v = initial.playbackSpeed;
    return v === 0.5 || v === 0.75 || v === 1 || v === 1.15 || v === 1.25 || v === 1.5 || v === 2
      ? v
      : 1;
  });
  const eqSupported = useMemo(() => isWebAudioEqSupported(), []);
  const volumeFadeSupported = useMemo(() => isSoftwareVolumeFadeSupported(), []);

  const [eqPreset, setEqPreset] = useState<EqPresetId>(() => {
    if (!isWebAudioEqSupported()) return 'flat';
    const v = initial.eqPreset;
    return EQ_PRESETS.some((p) => p.id === v) ? (v as EqPresetId) : 'flat';
  });

  const [sleepMode, setSleepMode] = useState<SleepTimerMode>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const sleepDeadlineRef = useRef<number | null>(null);
  const sleepFadeStartRef = useRef<number>(1);
  const sleepModeRef = useRef<SleepTimerMode>(null);
  const onPauseRef = useRef(onPause);
  const showToastRef = useRef(showToast);
  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);
  const crossfadeSecRef = useRef(crossfadeSec);
  const repeatModeRef = useRef(repeatMode);

  sleepModeRef.current = sleepMode;
  onPauseRef.current = onPause;
  showToastRef.current = showToast;
  volumeRef.current = volume;
  isMutedRef.current = isMuted;
  crossfadeSecRef.current = crossfadeSec;
  repeatModeRef.current = repeatMode;

  // Persist user preferences
  useEffect(() => {
    try {
      const payload: StoredExtras = { crossfadeSec, playbackSpeed, eqPreset };
      localStorage.setItem(EXTRAS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [crossfadeSec, playbackSpeed, eqPreset]);

  // Web Audio lazy 5-band EQ graph (only attached when user picks a non-flat preset so
  // iPadOS background audio stays untouched when EQ is Flat).
  const audioCtxRef = useRef<AudioContext | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[] | null>(null);
  const eqConnectedRef = useRef<boolean>(false);

  const applyEqPreset = useCallback(
    (presetId: EqPresetId) => {
      const audio = audioRef.current;
      const preset = EQ_PRESETS.find((p) => p.id === presetId) ?? EQ_PRESETS[0];

      if (!eqSupported) return;
      if (!eqConnectedRef.current) {
        if (presetId === 'flat' || !audio) return;
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) return;
          const ctx = new AudioCtx();
          const source = ctx.createMediaElementSource(audio);
          const filters = EQ_FREQUENCIES.map(({ freq, type }) => {
            const node = ctx.createBiquadFilter();
            node.type = type;
            node.frequency.value = freq;
            if (type === 'peaking') node.Q.value = 1.1;
            node.gain.value = 0;
            return node;
          });
          let prev: AudioNode = source;
          for (const f of filters) {
            prev.connect(f);
            prev = f;
          }
          prev.connect(ctx.destination);
          audioCtxRef.current = ctx;
          eqFiltersRef.current = filters;
          eqConnectedRef.current = true;
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
        } catch {
          // Graceful fallback if browser restricts MediaElementSource
          return;
        }
      }

      const filters = eqFiltersRef.current;
      if (filters) {
        const ctx = audioCtxRef.current;
        if (ctx && ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        preset.gains.forEach((gainDb, i) => {
          const f = filters[i];
          if (f) f.gain.value = gainDb;
        });
      }
    },
    [audioRef, eqSupported]
  );

  // Sync EQ whenever preset changes or audio starts playing
  useEffect(() => {
    applyEqPreset(eqPreset);
  }, [eqPreset, applyEqPreset]);

  useEffect(() => {
    if (isPlaying && eqConnectedRef.current && audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
  }, [isPlaying]);

  // Apply playbackRate with pitch preservation (safe in background on iPadOS Safari)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.preservesPitch = true;
    (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
    audio.playbackRate = playbackSpeed;
  }, [audioRef, playbackSpeed, currentTrackId]);

  // Clean up AudioContext on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        eqFiltersRef.current = null;
        eqConnectedRef.current = false;
      }
    };
  }, []);

  const setSleepTimer = useCallback((mode: SleepTimerMode) => {
    setSleepMode(mode);
    sleepFadeStartRef.current = 1;
    if (mode === null) {
      sleepDeadlineRef.current = null;
      setSleepRemainingSec(null);
      return;
    }
    if (mode === 'end-of-track') {
      sleepDeadlineRef.current = null;
      setSleepRemainingSec(null);
      showToastRef.current('Sleep timer set: pause at end of current song.');
      return;
    }
    sleepDeadlineRef.current = Date.now() + mode * 60_000;
    setSleepRemainingSec(mode * 60);
    showToastRef.current(`Sleep timer set for ${mode} minutes.`);
  }, []);

  // Sleep timer countdown ticker with smooth 3-second volume fade-out
  useEffect(() => {
    if (typeof sleepMode !== 'number') return;

    const tick = () => {
      const deadline = sleepDeadlineRef.current;
      if (!deadline) return;
      const remMs = deadline - Date.now();
      const remSec = Math.max(0, remMs / 1000);
      setSleepRemainingSec(Math.ceil(remSec));

      const audio = audioRef.current;
      const baseVol = isMutedRef.current ? 0 : volumeRef.current;

      if (remSec <= 0) {
        sleepDeadlineRef.current = null;
        setSleepMode(null);
        setSleepRemainingSec(null);
        sleepFadeStartRef.current = 1;
        onPauseRef.current();
        if (audio) audio.volume = baseVol;
        showToastRef.current('Sleep timer ended — playback paused.');
        return;
      }

      if (remSec <= 3 && audio) {
        const ratio = Math.max(0, remSec / 3);
        sleepFadeStartRef.current = ratio;
        audio.volume = baseVol * ratio;
      } else {
        sleepFadeStartRef.current = 1;
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [sleepMode, audioRef]);

  // Compute effective volume multiplier for crossfade + sleep fade-out
  const applyVolumeRamp = useCallback(
    (currentTime: number, trackDuration: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const baseVol = isMutedRef.current ? 0 : volumeRef.current;
      let mult = sleepFadeStartRef.current;

      const cf = crossfadeSecRef.current;
      if (cf > 0 && repeatModeRef.current !== 'one' && trackDuration > cf * 2.2) {
        const fadeIn = Math.min(1, Math.max(0, currentTime / cf));
        const remaining = Math.max(0, trackDuration - currentTime);
        const fadeOut = Math.min(1, Math.max(0, remaining / cf));
        mult *= Math.min(fadeIn, fadeOut);
      }

      if (!volumeFadeSupported) return;
      audio.volume = Math.max(0, Math.min(1, baseVol * mult));
    },
    [audioRef, volumeFadeSupported]
  );

  // Restore base volume when crossfade/sleep timer changes, volume changes, or track changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !volumeFadeSupported) return;
    const sleepActiveFade =
      typeof sleepMode === 'number' &&
      sleepDeadlineRef.current !== null &&
      sleepDeadlineRef.current - Date.now() <= 3000;
    if (!sleepActiveFade) {
      sleepFadeStartRef.current = 1;
    }
    if (sleepMode === null && crossfadeSec === 0) {
      audio.volume = isMuted ? 0 : volume;
    } else if (Number.isFinite(audio.duration) && audio.duration > 0) {
      applyVolumeRamp(audio.currentTime || 0, audio.duration);
    } else {
      audio.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted, crossfadeSec, sleepMode, currentTrackId, volumeFadeSupported, audioRef, applyVolumeRamp]);

  // Returns true if playback should pause instead of advancing at track end
  const consumeEndOfTrackSleep = useCallback((): boolean => {
    if (sleepModeRef.current === 'end-of-track') {
      setSleepMode(null);
      setSleepRemainingSec(null);
      sleepDeadlineRef.current = null;
      showToastRef.current('Sleep timer ended — paused after track.');
      return true;
    }
    return false;
  }, []);

  const hasActiveExtras =
    sleepMode !== null || playbackSpeed !== 1 || crossfadeSec > 0 || eqPreset !== 'flat';

  const sleepBadge =
    sleepMode === 'end-of-track'
      ? 'End'
      : typeof sleepRemainingSec === 'number'
        ? formatSleepCountdown(sleepRemainingSec)
        : undefined;

  return {
    crossfadeSec,
    setCrossfadeSec,
    playbackSpeed,
    setPlaybackSpeed,
    eqPreset,
    setEqPreset,
    eqSupported,
    volumeFadeSupported,
    sleepMode,
    sleepRemainingSec,
    setSleepTimer,
    hasActiveExtras,
    sleepBadge,
    applyVolumeRamp,
    consumeEndOfTrackSleep,
  };
}
