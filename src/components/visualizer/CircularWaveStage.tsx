import React, { useEffect, useRef } from 'react';
import { BeatAnimationTrack, TrackRecord } from '../../types/music';
import {
  createSpectrumBuffers,
  samplePreloadedAnimation,
  sampleSyntheticVisualizerFrame,
} from '../../utils/audioVisualizer';
import { ArtworkTile } from '../ArtworkTile';
import {
  BeatContourWave,
  buildPalette,
  drawClosedSmoothWave,
  DrumStreak,
  DustMote,
  TunnelRing,
  VisualMode,
  VisualThemeId,
} from './visualizerTheme';

export interface CircularWaveStageProps {
  isActive: boolean;
  track: TrackRecord;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  preloadedAnimation?: BeatAnimationTrack | null;
  isPlaying: boolean;
  visualMode?: VisualMode;
  themeId?: VisualThemeId;
  accentColorOverride?: string;
  maxStageSize?: number;
  fpsBadgeRef?: React.RefObject<HTMLSpanElement | null>;
  className?: string;
}

/**
 * Reusable 60 FPS 2D circular wave + reactive album-cover disc stage.
 */
export const CircularWaveStage: React.FC<CircularWaveStageProps> = React.memo(({
  isActive,
  track,
  audioRef,
  preloadedAnimation = null,
  isPlaying,
  visualMode = 'drift',
  themeId = 'track',
  accentColorOverride,
  maxStageSize = 680,
  fpsBadgeRef,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const discRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);

  const modeRef = useRef<VisualMode>(visualMode);
  modeRef.current = visualMode;

  const preloadedRef = useRef<BeatAnimationTrack | null>(preloadedAnimation);
  preloadedRef.current = preloadedAnimation;

  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;

  const startLoopRef = useRef<(() => void) | null>(null);

  const activePalette = buildPalette(themeId, track.dominantColor, accentColorOverride);

  useEffect(() => {
    if (!isActive) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx =
      canvas.getContext('2d', {
        alpha: true,
        desynchronized: true,
      } as CanvasRenderingContext2DSettings) || canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const palette = buildPalette(themeId, track.dominantColor, accentColorOverride);

    const HALF_BINS = 32;
    const TOTAL_PTS = HALF_BINS * 2;
    const rawBins = new Float32Array(TOTAL_PTS);
    const smoothedBins = new Float32Array(TOTAL_PTS);
    const { bins: sampledBins, wave: sampledWave } = createSpectrumBuffers(HALF_BINS, 64);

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
    const dustCount = maxStageSize <= 260 ? 18 : 34;
    const dust: DustMote[] = Array.from({ length: dustCount }, () => ({
      angle: Math.random() * Math.PI * 2,
      dist: Math.random() * 110,
      speed: 0.25 + Math.random() * 0.55,
      size: 0.9 + Math.random() * 1.1,
      alpha: 0.14 + Math.random() * 0.26,
      life: Math.random() * 120,
      maxLife: 130 + Math.random() * 130,
    }));

    let dpr = 1;
    let stageSize = Math.min(maxStageSize, 320);
    let maxSafeRadius = stageSize * 0.475;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const available = Math.floor(Math.min(rect.width, rect.height));
      if (available <= 0) return;
      stageSize = Math.max(150, Math.min(maxStageSize, available));
      dpr = stageSize > 420 ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);

      canvas.style.width = `${stageSize}px`;
      canvas.style.height = `${stageSize}px`;
      canvas.width = Math.floor(stageSize * dpr);
      canvas.height = Math.floor(stageSize * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      maxSafeRadius = Math.max(66, stageSize * 0.475);

      if (discRef.current) {
        const coreSize = Math.round(maxSafeRadius * 0.5 * 2);
        discRef.current.style.width = `${coreSize}px`;
        discRef.current.style.height = `${coreSize}px`;
      }
    };

    resize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resize);
      ro.observe(container);
    }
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
        if (fpsBadgeRef?.current) {
          fpsBadgeRef.current.textContent = `${measured} FPS`;
        }
        fpsFrames = 0;
        fpsStart = now;
      }

      const cx = stageSize * 0.5;
      const cy = stageSize * 0.5;
      const halfMin = stageSize * 0.5;

      const preloaded = preloadedRef.current;
      const audioEl = audioRef?.current;

      const playing = isPlayingRef.current;
      const frame =
        playing && preloaded
          ? samplePreloadedAnimation(
              preloaded,
              audioEl ? audioEl.currentTime : 0,
              true,
              sampledBins,
              sampledWave
            )
          : sampleSyntheticVisualizerFrame(
              audioEl ? audioEl.currentTime : 0,
              playing,
              sampledBins,
              sampledWave
            );

      const rawBass = frame.hasLiveSignal ? frame.bass : 0;
      const rawMid = frame.hasLiveSignal ? frame.mid : 0;
      const rawHigh = frame.hasLiveSignal ? frame.treble : 0;
      const rawOverall = frame.hasLiveSignal ? frame.energy : 0;

      smoothBass += (rawBass - smoothBass) * 0.28 * dtScale;
      smoothMid += (rawMid - smoothMid) * 0.24 * dtScale;
      smoothHigh += (rawHigh - smoothHigh) * 0.28 * dtScale;
      smoothOverall += (rawOverall - smoothOverall) * 0.25 * dtScale;

      const bassDelta = rawBass - prevBass;
      prevBass = rawBass;
      rollingBass = rollingBass * 0.9 + rawBass * 0.1;

      const isPreloadedDrop =
        frame.isPreloaded && frame.beatImpulse > 0.72 && now - lastDropAt > 1100;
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
        opticalSplit = 1.0;
        drumTickAlpha = 0.9;
        const streakCount = stageSize <= 260 ? 8 : 14;
        for (let i = 0; i < streakCount; i++) {
          drumStreaks.push({
            angle: (i / streakCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.12,
            dist: 2,
            length: (stageSize <= 260 ? 14 : 28) + Math.random() * (stageSize <= 260 ? 22 : 44),
            speed: 5 + Math.random() * 5,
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
          speed: isDrop ? 4.4 : 2.6,
          ampScale: isDrop ? 1.22 : 0.92,
          alpha: isDrop ? 0.54 : 0.34,
          rotationOffset: rotation,
          color: isDrop ? palette.rim : palette.accent,
        });
        if (beatWaves.length > 5) beatWaves.shift();

        const beatStreakCount = stageSize <= 260 ? 2 : 4;
        for (let i = 0; i < beatStreakCount; i++) {
          drumStreaks.push({
            angle: (i / beatStreakCount) * Math.PI * 2 + Math.random() * 0.7,
            dist: 2,
            length: (stageSize <= 260 ? 10 : 16) + Math.random() * 18,
            speed: 4 + Math.random() * 3.5,
            alpha: 0.34,
            life: 0,
            maxLife: 20,
          });
        }
        if (drumStreaks.length > 32) {
          drumStreaks.splice(0, drumStreaks.length - 32);
        }

        if (modeRef.current === 'tunnel') {
          tunnelRings.push({
            radius: maxSafeRadius * 0.5,
            alpha: 0.46,
            width: 1.3,
          });
        }
      }

      const targetScale = frame.hasLiveSignal ? Math.min(0.08, smoothOverall * 0.06) : 0;
      const springForce = (targetScale - springScale) * 0.24;
      springVel = (springVel + springForce) * 0.72;
      springScale += springVel;

      opticalSplit *= Math.pow(0.86, dtScale);
      beatWavePulse *= Math.pow(0.86, dtScale);
      drumTickAlpha *= Math.pow(0.86, dtScale);
      rotation +=
        (playing ? 0.002 + smoothOverall * 0.007 + smoothHigh * 0.004 : 0) * dtScale;

      if (frame.hasLiveSignal) {
        const targetPeak = Math.max(0.24, smoothOverall * 1.15);
        peakEnvelope += (targetPeak - peakEnvelope) * 0.06;
      }
      const autoGain = frame.hasLiveSignal
        ? Math.min(1.45, Math.max(0.85, 0.44 / peakEnvelope))
        : 1;
      const beatBoost =
        1 + beatWavePulse * 0.58 + (frame.isPreloaded ? frame.beatImpulse * 0.35 : 0);
      const timeSec = now * 0.001;

      for (let i = 0; i < HALF_BINS; i++) {
        let target = 0;
        if (frame.hasLiveSignal) {
          const t = i / (HALF_BINS - 1);
          const raw = sampledBins[i];
          const contrasted = Math.max(0, (raw - 0.06) / 0.94);
          const freqLift = 0.88 + t * 0.72;
          target = Math.min(1.65, Math.pow(contrasted, 1.25) * freqLift * autoGain * beatBoost);
        } else if (playing) {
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
            smoothMid * halfMin * 0.035 +
              smoothOverall * halfMin * 0.055 +
              springScale * (stageSize * 0.17)
          )
      );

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
        if (playing) {
          d.dist += d.speed * dustSpeedBoost * dtScale;
          d.life += dtScale;
        }
        const dr = baseRadius + 8 + d.dist;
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

      // 3. Precision outer rotating ring
      const outerRingR = Math.min(maxSafeRadius - 4, baseRadius + halfMin * 0.34);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.06 + drumTickAlpha * 0.1})`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, outerRingR, 0, Math.PI * 2);
      ctx.stroke();

      // 4. Optional Tunnel Rings
      const activeMode = modeRef.current;
      if (activeMode === 'tunnel') {
        if (playing && Math.random() < 0.045 + smoothOverall * 0.09) {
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
      const maxAmp = Math.max(14, (maxSafeRadius - baseRadius - 6) * 0.68);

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

        drawClosedSmoothWave(ctx, mainXs, mainYs, TOTAL_PTS, palette.glow, 5.5, palette.fillTint);
        drawClosedSmoothWave(ctx, mainXs, mainYs, TOTAL_PTS, palette.rim, 1.8, null);
      }

      // 6. Razor rim wrapping center core artwork disc
      const coreRadius = baseRadius * 0.97;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
      ctx.strokeStyle = palette.glow;
      ctx.lineWidth = 6.0;
      ctx.stroke();
      ctx.strokeStyle = palette.rim;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (
        playing ||
        beatWaves.length > 0 ||
        tunnelRings.length > 0 ||
        drumStreaks.length > 0 ||
        opticalSplit > 0.02
      ) {
        rafId = window.requestAnimationFrame(drawLoop);
      } else {
        rafId = 0;
      }
    };

    const ensureRunning = () => {
      if (!rafId) {
        lastFrameAt = performance.now();
        rafId = window.requestAnimationFrame(drawLoop);
      }
    };
    startLoopRef.current = ensureRunning;
    ensureRunning();

    return () => {
      startLoopRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [
    isActive,
    audioRef,
    track.dominantColor,
    track.id,
    themeId,
    accentColorOverride,
    maxStageSize,
    fpsBadgeRef,
  ]);

  useEffect(() => {
    if (isActive && isPlaying) {
      startLoopRef.current?.();
    }
  }, [isActive, isPlaying]);

  return (
    <div
      ref={containerRef}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden ${className}`}
    >
      <div
        ref={auraRef}
        className="pointer-events-none absolute h-[84%] w-[84%] rounded-full will-change-transform"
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
          style={{ width: 120, height: 120 }}
        >
          <ArtworkTile
            src={track.artworkUrl}
            alt={track.title}
            dominantColor={track.dominantColor}
            iconSize={maxStageSize <= 260 ? 'md' : 'lg'}
            className="h-full w-full rounded-full"
          />
        </div>
      </div>
    </div>
  );
});
