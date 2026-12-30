import React, { useEffect, useRef } from 'react';
import { BeatAnimationTrack } from '../../types/music';
import {
  createSpectrumBuffers,
  samplePreloadedAnimation,
  sampleSyntheticVisualizerFrame,
} from '../../utils/audioVisualizer';
import { readThemeAccent } from './visualizerTheme';

export interface MiniCircularWaveIconProps {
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
      const accent = readThemeAccent();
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
          : sampleSyntheticVisualizerFrame(
              audioEl ? audioEl.currentTime : 0,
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
