import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Crown,
  Heart,
  Loader2,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import { BeatAnimationTrack, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import {
  createSpectrumBuffers,
  ensureAudioAnalyser,
  sampleAudioSpectrum,
  samplePreloadedAnimation,
} from '../utils/audioVisualizer';
import { ArtworkTile } from './ArtworkTile';

type VisualMode = 'drift' | 'crown' | 'tunnel';
type VisualThemeId = 'track' | 'crimson' | 'mono' | 'violet';

interface CircleThemePalette {
  id: VisualThemeId;
  label: string;
  rim: string;
  accent: string;
  glow: string;
  shadeOuter: string;
  shadeMid: string;
  fillTint: string;
  splitA: string;
  splitB: string;
}

function readThemeAccent(): string {
  if (typeof document === 'undefined') return '#10b981';
  return getComputedStyle(document.documentElement).getPropertyValue('--ev-accent').trim() || '#10b981';
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 16,
      parseInt(clean[1] + clean[1], 16) || 185,
      parseInt(clean[2] + clean[2], 16) || 129,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 16,
      parseInt(clean.slice(2, 4), 16) || 185,
      parseInt(clean.slice(4, 6), 16) || 129,
    ];
  }
  return [16, 185, 129];
}

function buildPalette(themeId: VisualThemeId, trackColor?: string): CircleThemePalette {
  if (themeId === 'crimson') {
    return {
      id: 'crimson',
      label: 'Blood',
      rim: '#f4f4f5',
      accent: '#dc2626',
      glow: 'rgba(220, 38, 38, 0.28)',
      shadeOuter: 'rgba(153, 27, 27, 0.09)',
      shadeMid: 'rgba(220, 38, 38, 0.17)',
      fillTint: 'rgba(220, 38, 38, 0.28)',
      splitA: 'rgba(220, 38, 38, 0.55)',
      splitB: 'rgba(244, 244, 245, 0.48)',
    };
  }
  if (themeId === 'mono') {
    return {
      id: 'mono',
      label: 'Obsidian',
      rim: '#fafafa',
      accent: '#a1a1aa',
      glow: 'rgba(255, 255, 255, 0.16)',
      shadeOuter: 'rgba(161, 161, 170, 0.08)',
      shadeMid: 'rgba(212, 212, 216, 0.14)',
      fillTint: 'rgba(244, 244, 245, 0.22)',
      splitA: 'rgba(161, 161, 170, 0.5)',
      splitB: 'rgba(255, 255, 255, 0.45)',
    };
  }
  if (themeId === 'violet') {
    return {
      id: 'violet',
      label: 'Dusk',
      rim: '#f4f4f5',
      accent: '#9333ea',
      glow: 'rgba(147, 51, 234, 0.26)',
      shadeOuter: 'rgba(107, 33, 168, 0.09)',
      shadeMid: 'rgba(147, 51, 234, 0.17)',
      fillTint: 'rgba(147, 51, 234, 0.26)',
      splitA: 'rgba(168, 85, 247, 0.55)',
      splitB: 'rgba(244, 244, 245, 0.48)',
    };
  }

  const rawHex = trackColor?.startsWith('#') ? trackColor : readThemeAccent();
  const [r, g, b] = hexToRgb(rawHex);
  return {
    id: 'track',
    label: 'Track',
    rim: '#f4f4f5',
    accent: rawHex,
    glow: `rgba(${r}, ${g}, ${b}, 0.28)`,
    shadeOuter: `rgba(${r}, ${g}, ${b}, 0.09)`,
    shadeMid: `rgba(${r}, ${g}, ${b}, 0.18)`,
    fillTint: `rgba(${r}, ${g}, ${b}, 0.28)`,
    splitA: `rgba(${r}, ${g}, ${b}, 0.55)`,
    splitB: 'rgba(244, 244, 245, 0.48)',
  };
}

interface MiniCircularWaveIconProps {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  isPlaying: boolean;
  isActive?: boolean;
}

/**
 * Compact 2D mirrored closed-wave circle button right beside the Like button.
 */
export const MiniCircularWaveIcon: React.FC<MiniCircularWaveIconProps> = ({
  audioRef,
  preloadedAnimation = null,
  isPlaying,
  isActive = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const preloadedRef = useRef<BeatAnimationTrack | null>(preloadedAnimation);
  preloadedRef.current = preloadedAnimation;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const size = 26;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const accent = readThemeAccent();
    const { bins, wave } = createSpectrumBuffers(20, 32);
    const pts = 24;
    const anglesCos = new Float32Array(pts);
    const anglesSin = new Float32Array(pts);
    for (let i = 0; i < pts; i++) {
      const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
      anglesCos[i] = Math.cos(a);
      anglesSin[i] = Math.sin(a);
    }

    const xs = new Float32Array(pts);
    const ys = new Float32Array(pts);

    let rafId = 0;
    let phase = 0;
    let smoothBass = 0;
    let beatImpulse = 0;

    const renderFrame = () => {
      const preloaded = preloadedRef.current;
      const audioEl = audioRef.current;

      const frame =
        isPlaying && preloaded
          ? samplePreloadedAnimation(
              preloaded,
              audioEl ? audioEl.currentTime : 0,
              true,
              bins,
              wave
            )
          : sampleAudioSpectrum(
              isPlaying && !preloaded ? ensureAudioAnalyser(audioEl) : null,
              isPlaying,
              bins,
              wave
            );

      const targetBass = frame.hasLiveSignal
        ? frame.bass
        : isPlaying
        ? 0.24 + 0.14 * Math.sin(phase * 2.1)
        : 0;
      const targetImpulse = frame.isPreloaded
        ? frame.beatImpulse
        : Math.max(0, targetBass - smoothBass) * 2.6;
      beatImpulse = Math.max(beatImpulse * 0.84, targetImpulse);
      smoothBass += (targetBass - smoothBass) * 0.44;
      phase += isPlaying ? 0.14 + smoothBass * 0.22 + beatImpulse * 0.12 : 0;

      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseR = Math.min(8.6, 6.2 + smoothBass * 1.4 + beatImpulse * 0.9);

      const half = pts / 2;
      for (let i = 0; i < half; i++) {
        const binVal = frame.hasLiveSignal ? bins[i % bins.length] : isPlaying ? 0.2 : 0;
        const ripple = isPlaying
          ? Math.max(0, Math.sin((i / half) * Math.PI * 3 + phase)) * (1.1 + beatImpulse * 1.6) +
            binVal * 2.2
          : 0;
        const r = Math.min(11.6, baseR + ripple);
        const opp = pts - 1 - i;
        xs[i] = cx + anglesCos[i] * r;
        ys[i] = cy + anglesSin[i] * r;
        xs[opp] = cx + anglesCos[opp] * r;
        ys[opp] = cy + anglesSin[opp] * r;
      }

      // Closed quadratic spline mirroring react-web-audio-master's silhouette
      ctx.beginPath();
      ctx.moveTo((xs[pts - 1] + xs[0]) * 0.5, (ys[pts - 1] + ys[0]) * 0.5);
      for (let i = 0; i < pts; i++) {
        const next = (i + 1) % pts;
        ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[next]) * 0.5, (ys[i] + ys[next]) * 0.5);
      }
      ctx.closePath();

      ctx.fillStyle = isActive || isPlaying ? accent : '#a1a1aa';
      ctx.globalAlpha = isPlaying ? 0.24 : 0.1;
      ctx.fill();

      ctx.strokeStyle = isActive || isPlaying ? '#f4f4f5' : '#a1a1aa';
      ctx.lineWidth = 1.45;
      ctx.globalAlpha = isActive || isPlaying ? 0.96 : 0.78;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(4.6, 3.0 + smoothBass * 1.1 + beatImpulse * 0.6), 0, Math.PI * 2);
      ctx.fillStyle = '#09090d';
      ctx.globalAlpha = 0.95;
      ctx.fill();
      ctx.strokeStyle = isActive || isPlaying ? accent : '#a1a1aa';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      if (isPlaying && !isActive) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [audioRef, isPlaying, isActive, preloadedAnimation]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: 26, height: 26 }}
      className="pointer-events-none block"
      aria-hidden="true"
    />
  );
};

interface CircularWaveVisualizerProps {
  isOpen: boolean;
  track: TrackRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  isPreloadingTrack?: boolean;
  isPlaying: boolean;
  duration: number;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onToggleFavorite: (trackId: string) => void;
}

interface BeatContourWave {
  bins: Float32Array;
  dist: number;
  speed: number;
  ampScale: number;
  alpha: number;
  rotationOffset: number;
  color: string;
}

interface TunnelRing {
  radius: number;
  alpha: number;
  width: number;
}

interface DrumStreak {
  angle: number;
  dist: number;
  length: number;
  speed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface DustMote {
  angle: number;
  dist: number;
  speed: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
}

function drawClosedSmoothWave(
  ctx: CanvasRenderingContext2D,
  xs: Float32Array,
  ys: Float32Array,
  count: number,
  strokeStyle: string | null,
  lineWidth: number,
  fillStyle: string | null
) {
  if (count < 3) return;
  ctx.beginPath();
  ctx.moveTo((xs[count - 1] + xs[0]) * 0.5, (ys[count - 1] + ys[0]) * 0.5);
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? i + 1 : 0;
    ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[next]) * 0.5, (ys[i] + ys[next]) * 0.5);
  }
  ctx.closePath();

  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export const CircularWaveVisualizer: React.FC<CircularWaveVisualizerProps> = React.memo(({
  isOpen,
  track,
  audioRef,
  preloadedAnimation = null,
  isPreloadingTrack = false,
  isPlaying,
  duration,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleFavorite,
}) => {
  const currentTime = usePlaybackTime();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const discRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const fpsBadgeRef = useRef<HTMLSpanElement | null>(null);

  const [visualMode, setVisualMode] = useState<VisualMode>('drift');
  const [themeId, setThemeId] = useState<VisualThemeId>('crimson');
  const modeRef = useRef<VisualMode>(visualMode);
  modeRef.current = visualMode;

  const preloadedRef = useRef<BeatAnimationTrack | null>(preloadedAnimation);
  preloadedRef.current = preloadedAnimation;

  useEffect(() => {
    if (isOpen && !preloadedAnimation && audioRef.current) {
      ensureAudioAnalyser(audioRef.current);
    }
  }, [isOpen, preloadedAnimation, audioRef]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const activePalette = buildPalette(themeId, track?.dominantColor);

  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx =
      canvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      } as CanvasRenderingContext2DSettings) || canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const palette = buildPalette(themeId, track?.dominantColor);

    const HALF_BINS = 32;
    const TOTAL_PTS = HALF_BINS * 2; // 64 mirrored contour points (matching react-web-audio-master)
    const rawBins = new Float32Array(TOTAL_PTS);
    const smoothedBins = new Float32Array(TOTAL_PTS);
    const { bins: sampledBins, wave: sampledWave } = createSpectrumBuffers(HALF_BINS, 64);

    // Preallocated scratch coordinate arrays for zero-GC spline construction at 60 FPS
    const outerXs = new Float32Array(TOTAL_PTS);
    const outerYs = new Float32Array(TOTAL_PTS);
    const midXs = new Float32Array(TOTAL_PTS);
    const midYs = new Float32Array(TOTAL_PTS);
    const mainXs = new Float32Array(TOTAL_PTS);
    const mainYs = new Float32Array(TOTAL_PTS);
    const splitAXs = new Float32Array(TOTAL_PTS);
    const splitBXs = new Float32Array(TOTAL_PTS);
    const waveXs = new Float32Array(TOTAL_PTS);
    const waveYs = new Float32Array(TOTAL_PTS);

    const beatWaves: BeatContourWave[] = [];
    const tunnelRings: TunnelRing[] = [];
    const drumStreaks: DrumStreak[] = [];
    const dust: DustMote[] = Array.from({ length: 36 }, () => ({
      angle: Math.random() * Math.PI * 2,
      dist: Math.random() * 140,
      speed: 0.25 + Math.random() * 0.55,
      size: 0.9 + Math.random() * 1.1,
      alpha: 0.14 + Math.random() * 0.26,
      life: Math.random() * 120,
      maxLife: 130 + Math.random() * 130,
    }));

    let dpr = 1;
    let stageSize = 520;
    let maxSafeRadius = 240;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      stageSize = Math.max(260, Math.min(680, Math.floor(Math.min(rect.width, rect.height))));
      dpr = stageSize > 420 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);

      canvas.style.width = `${stageSize}px`;
      canvas.style.height = `${stageSize}px`;
      canvas.width = Math.floor(stageSize * dpr);
      canvas.height = Math.floor(stageSize * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      maxSafeRadius = Math.max(82, stageSize * 0.475);

      if (discRef.current) {
        const coreSize = Math.round(maxSafeRadius * 0.5 * 2);
        discRef.current.style.width = `${coreSize}px`;
        discRef.current.style.height = `${coreSize}px`;
      }
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let rotation = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothHigh = 0;
    let smoothOverall = 0;
    let peakEnvelope = 0.35;
    let beatWavePulse = 0;
    let rollingBass = 0.12;
    let prevBass = 0;
    let springScale = 0;
    let springVel = 0;
    let opticalSplit = 0;
    let drumTickAlpha = 0;
    let lastBeatAt = 0;
    let lastDropAt = 0;
    let lastFrameAt = performance.now();
    let fpsStart = lastFrameAt;
    let fpsFrames = 0;

    const buildMirroredContour = (
      cx: number,
      cy: number,
      baseR: number,
      spectrum: Float32Array,
      scaleAmp: number,
      angleOffset: number,
      outX: Float32Array,
      outY: Float32Array
    ) => {
      for (let i = 0; i < TOTAL_PTS; i++) {
        const angle = (i / TOTAL_PTS) * Math.PI * 2 - Math.PI / 2 + rotation + angleOffset;
        const r = Math.min(maxSafeRadius - 4, baseR + spectrum[i] * scaleAmp);
        outX[i] = cx + Math.cos(angle) * r;
        outY[i] = cy + Math.sin(angle) * r;
      }
    };

    const spawnDust = (idx: number) => {
      dust[idx] = {
        angle: Math.random() * Math.PI * 2,
        dist: 0,
        speed: 0.25 + Math.random() * 0.55,
        size: 0.9 + Math.random() * 1.1,
        alpha: 0.14 + Math.random() * 0.26,
        life: 0,
        maxLife: 130 + Math.random() * 130,
      };
    };

    const drawLoop = (now: number) => {
      const elapsedMs = now - lastFrameAt;
      if (elapsedMs < 9.5) {
        rafId = window.requestAnimationFrame(drawLoop);
        return;
      }
      const dtScale = Math.min(2.0, Math.max(0.5, elapsedMs / 16.6667));
      lastFrameAt = now;

      fpsFrames++;
      if (now - fpsStart >= 500) {
        const measured = Math.min(60, Math.round((fpsFrames * 1000) / (now - fpsStart)));
        if (fpsBadgeRef.current) {
          fpsBadgeRef.current.textContent = `${measured} FPS`;
        }
        fpsFrames = 0;
        fpsStart = now;
      }

      const cx = stageSize * 0.5;
      const cy = stageSize * 0.5;
      const halfMin = stageSize * 0.5;

      const preloaded = preloadedRef.current;
      const audioEl = audioRef.current;

      const frame =
        isPlaying && preloaded
          ? samplePreloadedAnimation(
              preloaded,
              audioEl ? audioEl.currentTime : 0,
              true,
              sampledBins,
              sampledWave
            )
          : sampleAudioSpectrum(
              isPlaying && !preloaded ? ensureAudioAnalyser(audioEl) : null,
              isPlaying,
              sampledBins,
              sampledWave
            );

      const rawBass = frame.hasLiveSignal ? frame.bass : 0;
      const rawMid = frame.hasLiveSignal ? frame.mid : 0;
      const rawHigh = frame.hasLiveSignal ? frame.treble : 0;
      const rawOverall = frame.hasLiveSignal
        ? frame.energy
        : 0;

      smoothBass += (rawBass - smoothBass) * 0.28 * dtScale;
      smoothMid += (rawMid - smoothMid) * 0.24 * dtScale;
      smoothHigh += (rawHigh - smoothHigh) * 0.28 * dtScale;
      smoothOverall += (rawOverall - smoothOverall) * 0.25 * dtScale;

      const bassDelta = rawBass - prevBass;
      prevBass = rawBass;
      rollingBass = rollingBass * 0.9 + rawBass * 0.1;

      const isPreloadedDrop = frame.isPreloaded && frame.beatImpulse > 0.72 && now - lastDropAt > 1100;
      const isLiveDrop =
        !frame.isPreloaded &&
        rawBass > rollingBass * 1.38 &&
        rawOverall > 0.5 &&
        now - lastDropAt > 1400;
      const isDrop = frame.hasLiveSignal && (isPreloadedDrop || isLiveDrop);

      const isBeat =
        frame.hasLiveSignal &&
        ((frame.isPreloaded && frame.beatImpulse > 0.45) ||
          (rawBass > 0.26 && rawBass > rollingBass * 1.2 && bassDelta > 0.04)) &&
        now - lastBeatAt > 210;

      if (isDrop) {
        lastDropAt = now;
        springVel += 0.032;
        opticalSplit = 1.0;
        drumTickAlpha = 0.9;
        for (let i = 0; i < 14; i++) {
          drumStreaks.push({
            angle: (i / 14) * Math.PI * 2 + (Math.random() - 0.5) * 0.12,
            dist: 2,
            length: 28 + Math.random() * 44,
            speed: 7 + Math.random() * 5,
            alpha: 0.58,
            life: 0,
            maxLife: 28,
          });
        }
      }

      if (isBeat) {
        lastBeatAt = now;
        beatWavePulse = 1.0;
        drumTickAlpha = Math.max(drumTickAlpha, 0.68);
        opticalSplit = Math.max(opticalSplit, 0.42);
        springVel += 0.015;

        beatWaves.push({
          bins: new Float32Array(smoothedBins),
          dist: 4,
          speed: isDrop ? 4.8 : 2.9,
          ampScale: isDrop ? 1.25 : 0.95,
          alpha: isDrop ? 0.56 : 0.36,
          rotationOffset: rotation,
          color: isDrop ? palette.rim : palette.accent,
        });
        if (beatWaves.length > 5) beatWaves.shift();

        for (let i = 0; i < 4; i++) {
          drumStreaks.push({
            angle: (i / 4) * Math.PI * 2 + Math.random() * 0.7,
            dist: 2,
            length: 16 + Math.random() * 24,
            speed: 4.5 + Math.random() * 3.5,
            alpha: 0.36,
            life: 0,
            maxLife: 20,
          });
        }
        if (drumStreaks.length > 36) {
          drumStreaks.splice(0, drumStreaks.length - 36);
        }

        if (modeRef.current === 'tunnel') {
          tunnelRings.push({
            radius: maxSafeRadius * 0.5,
            alpha: 0.46,
            width: 1.3,
          });
        }
      }

      // Damped spring physics from react-web-audio-master
      const targetScale = frame.hasLiveSignal ? Math.min(0.08, smoothOverall * 0.06) : 0;
      const springForce = (targetScale - springScale) * 0.24;
      springVel = (springVel + springForce) * 0.72;
      springScale += springVel;

      opticalSplit *= Math.pow(0.86, dtScale);
      beatWavePulse *= Math.pow(0.86, dtScale);
      drumTickAlpha *= Math.pow(0.86, dtScale);
      rotation +=
        (isPlaying
          ? 0.002 + smoothOverall * 0.007 + smoothHigh * 0.004
          : 0) * dtScale;

      // Update mirrored 64-point spectrum (halfBins = 32 mirrored cleanly around circle)
      if (frame.hasLiveSignal) {
        const targetPeak = Math.max(0.24, smoothOverall * 1.15);
        peakEnvelope += (targetPeak - peakEnvelope) * 0.06;
      }
      const autoGain = frame.hasLiveSignal
        ? Math.min(1.45, Math.max(0.85, 0.44 / peakEnvelope))
        : 1;
      const beatBoost = 1 + beatWavePulse * 0.58 + (frame.isPreloaded ? frame.beatImpulse * 0.35 : 0);
      const timeSec = now * 0.001;

      for (let i = 0; i < HALF_BINS; i++) {
        let target = 0;
        if (frame.hasLiveSignal) {
          const t = i / (HALF_BINS - 1);
          const raw = sampledBins[i];
          const contrasted = Math.max(0, (raw - 0.06) / 0.94);
          const freqLift = 0.88 + t * 0.72;
          target = Math.min(1.65, Math.pow(contrasted, 1.25) * freqLift * autoGain * beatBoost);
        } else if (isPlaying) {
          const lobe = Math.max(0, Math.sin(timeSec * 2.2 + i * 0.52));
          target = 0.04 + Math.pow(lobe, 2) * 0.14;
        }
        const cur = rawBins[i];
        const nextVal = cur + (target - cur) * (target > cur ? 0.52 : 0.18);
        rawBins[i] = nextVal;
        rawBins[TOTAL_PTS - 1 - i] = nextVal;
      }

      for (let i = 0; i < TOTAL_PTS; i++) {
        const prev = rawBins[(i - 1 + TOTAL_PTS) % TOTAL_PTS];
        const cur = rawBins[i];
        const next = rawBins[(i + 1) % TOTAL_PTS];
        smoothedBins[i] = prev * 0.18 + cur * 0.64 + next * 0.18;
      }

      const coreBaseR = maxSafeRadius * 0.5;
      const baseRadius = Math.min(
        maxSafeRadius * 0.62,
        coreBaseR +
          Math.min(
            halfMin * 0.08,
            smoothMid * halfMin * 0.035 + smoothOverall * halfMin * 0.055 + springScale * 90
          )
      );

      // Sync central cover disc GPU transform smoothly with circle spring
      if (discRef.current) {
        const coreRadius = baseRadius * 0.97;
        const discScale = Math.min(1.22, coreRadius / coreBaseR);
        discRef.current.style.transform = `scale3d(${discScale.toFixed(3)}, ${discScale.toFixed(3)}, 1)`;
      }

      if (auraRef.current) {
        const auraScale = (0.9 + smoothOverall * 0.3 + beatWavePulse * 0.15).toFixed(3);
        const auraAlpha = Math.min(0.82, 0.28 + smoothOverall * 0.45).toFixed(2);
        auraRef.current.style.transform = `scale3d(${auraScale}, ${auraScale}, 1)`;
        auraRef.current.style.opacity = auraAlpha;
      }

      ctx.clearRect(0, 0, stageSize, stageSize);

      // 1. Dust motes
      const dustSpeedBoost = 1 + smoothOverall * 1.8;
      ctx.fillStyle = 'rgba(244, 244, 245, 0.82)';
      for (let i = dust.length - 1; i >= 0; i--) {
        const d = dust[i];
        if (isPlaying) {
          d.dist += d.speed * dustSpeedBoost * dtScale;
          d.life += dtScale;
        }
        const dr = baseRadius + 10 + d.dist;
        if (d.life >= d.maxLife || dr > maxSafeRadius - 3) {
          spawnDust(i);
          continue;
        }
        const fade = Math.sin((d.life / d.maxLife) * Math.PI);
        const a = d.angle + rotation * 0.25;
        const dx = cx + Math.cos(a) * dr;
        const dy = cy + Math.sin(a) * dr;
        ctx.globalAlpha = Math.max(0, d.alpha * fade);
        ctx.fillRect(dx - d.size * 0.5, dy - d.size * 0.5, d.size, d.size);
      }
      ctx.globalAlpha = 1;

      // 2. Hairline drum streaks
      ctx.strokeStyle = palette.rim;
      ctx.lineWidth = 1;
      for (let i = drumStreaks.length - 1; i >= 0; i--) {
        const ds = drumStreaks[i];
        ds.dist += ds.speed * (1 + smoothOverall * 0.6) * dtScale;
        ds.life += dtScale;
        const rStart = baseRadius + ds.dist;
        const rEnd = Math.min(maxSafeRadius - 2, rStart + ds.length);
        if (ds.life >= ds.maxLife || rStart >= maxSafeRadius - 3) {
          drumStreaks.splice(i, 1);
          continue;
        }
        const cosA = Math.cos(ds.angle);
        const sinA = Math.sin(ds.angle);
        ctx.globalAlpha = Math.max(0, ds.alpha * (1 - ds.life / ds.maxLife));
        ctx.beginPath();
        ctx.moveTo(cx + cosA * rStart, cy + sinA * rStart);
        ctx.lineTo(cx + cosA * rEnd, cy + sinA * rEnd);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 3. Precision outer rotating ring clamped safely inside screen
      const outerRingR = Math.min(maxSafeRadius - 4, baseRadius + halfMin * 0.34);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.05 + drumTickAlpha * 0.1})`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, outerRingR, 0, Math.PI * 2);
      ctx.stroke();

      // 4. Optional Tunnel Rings
      const activeMode = modeRef.current;
      if (activeMode === 'tunnel') {
        if (isPlaying && Math.random() < 0.045 + smoothOverall * 0.09) {
          tunnelRings.push({ radius: baseRadius * 0.94, alpha: 0.38, width: 1.1 });
        }
        for (let i = tunnelRings.length - 1; i >= 0; i--) {
          const tr = tunnelRings[i];
          tr.radius += (2.4 + smoothOverall * 3.8) * dtScale;
          tr.alpha *= Math.pow(0.955, dtScale);
          if (tr.alpha < 0.02 || tr.radius >= maxSafeRadius - 2) {
            tunnelRings.splice(i, 1);
            continue;
          }
          ctx.strokeStyle = i % 2 === 0 ? palette.accent : palette.rim;
          ctx.globalAlpha = tr.alpha;
          ctx.lineWidth = tr.width;
          ctx.beginPath();
          ctx.arc(cx, cy, tr.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // 5. Shaded circular wave silhouettes + emitted contour beat waves
      const maxAmp = Math.max(20, (maxSafeRadius - baseRadius - 6) * 0.68);

      for (let i = beatWaves.length - 1; i >= 0; i--) {
        const bw = beatWaves[i];
        bw.dist += (bw.speed + smoothOverall * 1.4) * dtScale;
        bw.alpha *= Math.pow(0.925, dtScale);
        if (bw.alpha < 0.02 || baseRadius + bw.dist >= maxSafeRadius - 5) {
          beatWaves.splice(i, 1);
          continue;
        }
        buildMirroredContour(
          cx,
          cy,
          baseRadius + bw.dist,
          bw.bins,
          maxAmp * bw.ampScale,
          bw.rotationOffset - rotation,
          waveXs,
          waveYs
        );
        ctx.globalAlpha = bw.alpha;
        drawClosedSmoothWave(ctx, waveXs, waveYs, TOTAL_PTS, bw.color, 1.15, palette.shadeOuter);
      }
      ctx.globalAlpha = 1;

      buildMirroredContour(cx, cy, baseRadius, smoothedBins, maxAmp * 1.32, 0.05, outerXs, outerYs);
      buildMirroredContour(cx, cy, baseRadius, smoothedBins, maxAmp * 1.14, -0.03, midXs, midYs);
      buildMirroredContour(cx, cy, baseRadius, smoothedBins, maxAmp, 0, mainXs, mainYs);

      if (activeMode === 'crown') {
        ctx.beginPath();
        for (let i = 0; i < TOTAL_PTS; i++) {
          const angle = (i / TOTAL_PTS) * Math.PI * 2 - Math.PI / 2 + rotation;
          const midAngle = angle + Math.PI / TOTAL_PTS;
          const valleyR = baseRadius + 1;
          if (i === 0) ctx.moveTo(mainXs[i], mainYs[i]);
          else ctx.lineTo(mainXs[i], mainYs[i]);
          ctx.lineTo(cx + Math.cos(midAngle) * valleyR, cy + Math.sin(midAngle) * valleyR);
        }
        ctx.closePath();
        ctx.fillStyle = palette.fillTint;
        ctx.fill();
        ctx.strokeStyle = palette.rim;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        drawClosedSmoothWave(ctx, outerXs, outerYs, TOTAL_PTS, null, 0, palette.shadeOuter);
        drawClosedSmoothWave(ctx, midXs, midYs, TOTAL_PTS, null, 0, palette.shadeMid);

        if (opticalSplit > 0.06) {
          const offset = opticalSplit * 3.4;
          for (let i = 0; i < TOTAL_PTS; i++) {
            splitAXs[i] = mainXs[i] - offset;
            splitBXs[i] = mainXs[i] + offset;
          }
          ctx.globalAlpha = Math.min(0.45, opticalSplit * 0.45);
          drawClosedSmoothWave(ctx, splitAXs, mainYs, TOTAL_PTS, palette.splitA, 1.2, null);
          drawClosedSmoothWave(ctx, splitBXs, mainYs, TOTAL_PTS, palette.splitB, 1.2, null);
          ctx.globalAlpha = 1;
        }

        // Main smooth silhouette + crisp outer glow + razor rim (zero shadowBlur!)
        drawClosedSmoothWave(ctx, mainXs, mainYs, TOTAL_PTS, palette.glow, 6.0, palette.fillTint);
        drawClosedSmoothWave(ctx, mainXs, mainYs, TOTAL_PTS, palette.rim, 1.85, null);
      }

      // 6. Razor rim wrapping center core artwork disc
      const coreRadius = baseRadius * 0.97;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.strokeStyle = palette.glow;
      ctx.lineWidth = 6.5;
      ctx.stroke();
      ctx.strokeStyle = palette.rim;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (isPlaying || beatWaves.length > 0 || tunnelRings.length > 0 || drumStreaks.length > 0 || opticalSplit > 0.02) {
        rafId = window.requestAnimationFrame(drawLoop);
      }
    };

    rafId = window.requestAnimationFrame(drawLoop);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [isOpen, isPlaying, audioRef, track?.dominantColor, track?.id, themeId, preloadedAnimation]);

  if (typeof document === 'undefined') return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return createPortal(
    <AnimatePresence>
      {isOpen && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[9995] flex flex-col overflow-hidden bg-[#060608] text-white select-none"
        >
          {/* Top Bar */}
          <div className="pt-safe relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-8">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/10">
                <Waves className="h-4 w-4" style={{ color: activePalette.accent }} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tracking-wide text-white">
                    Circular Wave
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      preloadedAnimation
                        ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                        : 'border border-sky-400/35 bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {!preloadedAnimation && isPreloadingTrack && (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    )}
                    <span ref={fpsBadgeRef}>60 FPS</span>
                    <span>· {preloadedAnimation ? 'Preloaded' : 'Live'}</span>
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  {preloadedAnimation
                    ? 'Preloaded 60 FPS closed-contour wave simulation'
                    : 'Preloading 60 FPS keyframes in background...'}
                </div>
              </div>
            </div>

            {/* Mode + Theme Switcher */}
            <div className="hidden items-center gap-2 md:flex">
              <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1">
                {(
                  [
                    { id: 'drift', label: 'Drift', icon: Waves },
                    { id: 'crown', label: 'Crown', icon: Crown },
                    { id: 'tunnel', label: 'Tunnel', icon: Radio },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setVisualMode(id)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      visualMode === id
                        ? 'bg-white text-black shadow'
                        : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1">
                {(
                  [
                    { id: 'crimson', label: 'Blood' },
                    { id: 'track', label: 'Track' },
                    { id: 'mono', label: 'Obsidian' },
                    { id: 'violet', label: 'Dusk' },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setThemeId(id)}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      themeId === id
                        ? 'bg-white text-black shadow'
                        : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-zinc-200 transition hover:bg-white/20 hover:text-white"
              aria-label="Close circular visualizer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Center 2D Mirrored Circular Wave Stage */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4">
            <div
              ref={auraRef}
              className="pointer-events-none absolute h-[60vmin] w-[60vmin] max-h-[540px] max-w-[540px] rounded-full will-change-transform"
              style={{
                background: `radial-gradient(circle, ${activePalette.glow} 0%, ${activePalette.shadeOuter} 48%, transparent 72%)`,
                opacity: 0.35,
              }}
            />

            <canvas ref={canvasRef} className="relative z-10 block shrink-0" />

            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <div
                ref={discRef}
                className="overflow-hidden rounded-full shadow-2xl will-change-transform"
                style={{ width: 200, height: 200 }}
              >
                <ArtworkTile
                  src={track.artworkUrl}
                  alt={track.title}
                  dominantColor={track.dominantColor}
                  iconSize="lg"
                  className="h-full w-full rounded-full"
                />
              </div>
            </div>
          </div>

          {/* Mobile & Portrait iPad Mode + Theme Touch Switcher */}
          <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-center gap-2 px-4 pb-2 md:hidden">
            <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1">
              {(
                [
                  { id: 'drift', label: 'Drift' },
                  { id: 'crown', label: 'Crown' },
                  { id: 'tunnel', label: 'Tunnel' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVisualMode(id)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-xs font-medium transition ${
                    visualMode === id ? 'bg-white text-black shadow' : 'text-zinc-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] p-1">
              {(
                [
                  { id: 'crimson', label: 'Blood' },
                  { id: 'track', label: 'Track' },
                  { id: 'mono', label: 'Obsidian' },
                  { id: 'violet', label: 'Dusk' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setThemeId(id)}
                  className={`min-h-[34px] rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    themeId === id ? 'bg-white text-black shadow' : 'text-zinc-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Bottom Controls Strip */}
          <div className="pb-safe relative z-10 mx-auto w-full max-w-2xl shrink-0 px-6 pb-6 pt-1">
            <div className="mb-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="truncate text-base font-semibold text-white">
                  {track.title}
                </div>
                <div className="truncate text-xs text-zinc-400">
                  {track.artist} · {track.album}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onToggleFavorite(track.id)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-zinc-300 transition hover:bg-white/15"
                aria-label={track.isFavorite ? 'Remove favorite' : 'Mark favorite'}
              >
                <Heart
                  className={`h-4 w-4 ${
                    track.isFavorite ? 'fill-emerald-400 text-emerald-400' : ''
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <span className="w-10 text-right text-[11px] text-zinc-400 tabular-nums">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.1}
                value={Math.min(currentTime, duration || 1)}
                onChange={(e) => onSeek(parseFloat(e.target.value))}
                aria-label="Seek track"
                style={{
                  background: `linear-gradient(to right, #ffffff ${progressPct}%, rgba(255,255,255,0.2) ${progressPct}%)`,
                }}
                className="ev-slider h-1.5 flex-1 cursor-pointer appearance-none rounded-full"
              />
              <span className="w-10 text-[11px] text-zinc-400 tabular-nums">
                {formatTime(duration)}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={onPrev}
                className="flex h-11 w-11 items-center justify-center rounded-full text-zinc-200 transition hover:bg-white/10"
                aria-label="Previous track"
              >
                <SkipBack className="h-5 w-5 fill-current" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-black shadow-xl transition hover:scale-105 active:scale-95"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-6 w-6 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                className="flex h-11 w-11 items-center justify-center rounded-full text-zinc-200 transition hover:bg-white/10"
                aria-label="Next track"
              >
                <SkipForward className="h-5 w-5 fill-current" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
});
