import type { BeatAnimationTrack } from '../types/music';

export const PRELOAD_FPS = 60;
export const PRELOAD_STRIDE = 8;

export interface AudioAnalyserBundle {
  audioEl: HTMLAudioElement;
  context: AudioContext;
  analyser: AnalyserNode;
  freqData: Uint8Array<ArrayBuffer>;
  timeData: Uint8Array<ArrayBuffer>;
}

let sharedDecodeCtx: OfflineAudioContext | null = null;

function getDecodeContext(): BaseAudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedDecodeCtx) return sharedDecodeCtx;
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (OfflineCtx) {
    sharedDecodeCtx = new OfflineCtx(1, 1, 44100);
    return sharedDecodeCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return AudioCtx ? new AudioCtx() : null;
}

/**
 * Pure synchronous 60 FPS PCM DSP baker (runs cleanly inside the Web Worker thread).
 */
export function bakePcmToBeatAnimation(
  trackId: string,
  ch0: Float32Array,
  ch1: Float32Array | null,
  sampleRate: number,
  duration: number
): BeatAnimationTrack {
  const totalSamples = ch0.length;
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / PRELOAD_FPS));
  const frameCount = Math.max(1, Math.ceil(totalSamples / samplesPerFrame));

  const rawBass = new Float32Array(frameCount);
  const rawMid = new Float32Array(frameCount);
  const rawTreb = new Float32Array(frameCount);
  const rawBands = new Float32Array(frameCount * 4);

  const lpBassAlpha = 1 - Math.exp((-2 * Math.PI * 155) / sampleRate);
  const lpMidAlpha = 1 - Math.exp((-2 * Math.PI * 2200) / sampleRate);

  let lpBass = 0;
  let lpMid = 0;
  let prevSample = 0;

  let maxBass = 0.001;
  let maxMid = 0.001;
  let maxTreb = 0.001;
  let maxBand = 0.001;

  for (let f = 0; f < frameCount; f++) {
    const start = f * samplesPerFrame;
    const end = Math.min(totalSamples, start + samplesPerFrame);
    const len = Math.max(1, end - start);
    const quarterLen = Math.max(1, Math.floor(len / 4));

    let bassSumSq = 0;
    let midSumSq = 0;
    let trebSumSq = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;

    for (let i = start; i < end; i++) {
      const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];

      lpBass += lpBassAlpha * (s - lpBass);
      lpMid += lpMidAlpha * (s - lpMid);

      const midSignal = lpMid - lpBass;
      const highSignal = s - prevSample;
      prevSample = s;

      bassSumSq += lpBass * lpBass;
      midSumSq += midSignal * midSignal;
      trebSumSq += highSignal * highSignal;

      const rel = i - start;
      const absS = s < 0 ? -s : s;
      if (rel < quarterLen) b0 += absS;
      else if (rel < quarterLen * 2) b1 += absS;
      else if (rel < quarterLen * 3) b2 += absS;
      else b3 += absS;
    }

    const bassVal = Math.sqrt(bassSumSq / len);
    const midVal = Math.sqrt(midSumSq / len);
    const trebVal = Math.sqrt(trebSumSq / len);

    rawBass[f] = bassVal;
    rawMid[f] = midVal;
    rawTreb[f] = trebVal;

    const bandIdx = f * 4;
    const qInv = 1 / quarterLen;
    rawBands[bandIdx] = b0 * qInv;
    rawBands[bandIdx + 1] = b1 * qInv;
    rawBands[bandIdx + 2] = b2 * qInv;
    rawBands[bandIdx + 3] = b3 * qInv;

    if (bassVal > maxBass) maxBass = bassVal;
    if (midVal > maxMid) maxMid = midVal;
    if (trebVal > maxTreb) maxTreb = trebVal;
    const localMaxBand = Math.max(
      rawBands[bandIdx],
      rawBands[bandIdx + 1],
      rawBands[bandIdx + 2],
      rawBands[bandIdx + 3]
    );
    if (localMaxBand > maxBand) maxBand = localMaxBand;
  }

  const bassNormScale = 1 / (maxBass * 0.82);
  const midNormScale = 1 / (maxMid * 0.8);
  const trebNormScale = 1 / (maxTreb * 0.78);
  const bandNormScale = 1 / (maxBand * 0.8);

  const packed = new Uint8Array(frameCount * PRELOAD_STRIDE);
  let rollingBass = 0.08;
  let impulse = 0;
  let prevBassNorm = 0;

  for (let f = 0; f < frameCount; f++) {
    const bNorm = Math.pow(Math.min(1, rawBass[f] * bassNormScale), 0.78);
    const mNorm = Math.pow(Math.min(1, rawMid[f] * midNormScale), 0.78);
    const tNorm = Math.pow(Math.min(1, rawTreb[f] * trebNormScale), 0.75);

    const delta = bNorm - rollingBass;
    const rise = bNorm - prevBassNorm;
    prevBassNorm = bNorm;
    rollingBass = rollingBass * 0.9 + bNorm * 0.1;

    if (delta > 0.045 || rise > 0.075) {
      impulse = Math.min(1, Math.max(impulse, delta * 3.2 + rise * 2.2 + bNorm * 0.35));
    } else {
      impulse *= 0.86;
    }

    const p = f * PRELOAD_STRIDE;
    packed[p] = Math.round(bNorm * 255);
    packed[p + 1] = Math.round(mNorm * 255);
    packed[p + 2] = Math.round(tNorm * 255);
    packed[p + 3] = Math.round(impulse * 255);

    const bandIdx = f * 4;
    packed[p + 4] = Math.round(
      Math.pow(Math.min(1, rawBands[bandIdx] * bandNormScale), 0.75) * 255
    );
    packed[p + 5] = Math.round(
      Math.pow(Math.min(1, rawBands[bandIdx + 1] * bandNormScale), 0.75) * 255
    );
    packed[p + 6] = Math.round(
      Math.pow(Math.min(1, rawBands[bandIdx + 2] * bandNormScale), 0.75) * 255
    );
    packed[p + 7] = Math.round(
      Math.pow(Math.min(1, rawBands[bandIdx + 3] * bandNormScale), 0.75) * 255
    );
  }

  return {
    trackId,
    fps: PRELOAD_FPS,
    duration,
    frameCount,
    stride: PRELOAD_STRIDE,
    data: packed,
    updatedAt: Date.now(),
  };
}

/**
 * Decodes an offline audio Blob via the browser's C++ decoder thread without running DSP loops on main thread
 * when passed to a worker; or bakes locally as fallback.
 */
export async function decodeAudioForWorker(blob: Blob): Promise<{
  ch0Buffer: ArrayBuffer;
  ch1Buffer: ArrayBuffer | null;
  sampleRate: number;
  duration: number;
}> {
  const ctx = getDecodeContext();
  if (!ctx) {
    throw new Error('Web Audio API is unavailable for wave preloading.');
  }
  const arrayBuffer = await blob.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

  // Clone into standalone transferable Float32Arrays
  const ch0Copy = new Float32Array(audioBuffer.getChannelData(0));
  const ch1Copy =
    audioBuffer.numberOfChannels > 1 ? new Float32Array(audioBuffer.getChannelData(1)) : null;

  return {
    ch0Buffer: ch0Copy.buffer,
    ch1Buffer: ch1Copy ? ch1Copy.buffer : null,
    sampleRate: audioBuffer.sampleRate,
    duration: audioBuffer.duration,
  };
}

/**
 * Fallback main-thread cooperative baker if Web Workers are disabled.
 */
export async function precomputeBeatAnimation(
  trackId: string,
  blob: Blob
): Promise<BeatAnimationTrack> {
  const decoded = await decodeAudioForWorker(blob);
  const ch0 = new Float32Array(decoded.ch0Buffer);
  const ch1 = decoded.ch1Buffer ? new Float32Array(decoded.ch1Buffer) : null;
  return bakePcmToBeatAnimation(trackId, ch0, ch1, decoded.sampleRate, decoded.duration);
}

/**
 * Intentionally avoids attaching AudioContext.createMediaElementSource() to the live
 * <audio> element. On iPadOS / iOS WebKit (Safari & Standalone PWAs), routing an
 * HTMLAudioElement through a Web Audio AudioContext permanently hijacks audio output
 * and causes iPadOS to silence/freeze playback the instant the app is minimized or locked.
 *
 * EchoVault instead decodes tracks offline via OfflineAudioContext + Web Worker
 * (precomputeBeatAnimation) so background playback, AirPlay, and Lock Screen controls
 * run natively through the OS media pipeline at all times.
 */
export function ensureAudioAnalyser(
  _audioEl: HTMLAudioElement | null | undefined
): AudioAnalyserBundle | null {
  return null;
}

/**
 * Lightweight deterministic organic wave fallback used only during the brief ~1s window
 * while a track's true 60 FPS PCM beat wave finishes baking in the Web Worker.
 */
export function sampleSyntheticVisualizerFrame(
  currentTime: number,
  isPlaying: boolean,
  outBins: Float32Array,
  outWave: Float32Array
): SpectrumFrame {
  if (!isPlaying) {
    outBins.fill(0);
    outWave.fill(0);
    return {
      bass: 0,
      mid: 0,
      treble: 0,
      beatImpulse: 0,
      energy: 0,
      hasLiveSignal: false,
      isPreloaded: false,
      bins: outBins,
      wave: outWave,
    };
  }

  const t = Number.isFinite(currentTime) ? currentTime : 0;
  const beatPhase = (t * 2.0) % 1; // ~120 BPM gentle breathing pulse
  const beatDecay = Math.pow(Math.max(0, 1 - beatPhase * 2.2), 2);
  const bass = 0.28 + beatDecay * 0.34 + 0.08 * Math.sin(t * 3.1);
  const mid = 0.24 + 0.14 * Math.sin(t * 4.7 + 0.8) + beatDecay * 0.14;
  const treble = 0.18 + 0.12 * Math.cos(t * 7.3 + 1.4);
  const beatImpulse = beatDecay * 0.55;

  const phase = t * 6.5;
  for (let i = 0; i < outBins.length; i++) {
    const u = i / outBins.length;
    const h1 = 0.5 + 0.5 * Math.sin(u * Math.PI * 5 + phase);
    const h2 = 0.5 + 0.5 * Math.cos(u * Math.PI * 9 - phase * 1.25);
    const band = u < 0.3 ? bass : u < 0.65 ? mid : treble;
    outBins[i] = Math.min(0.95, band * (0.58 + 0.42 * h1) + beatImpulse * 0.18 * h2);
  }

  for (let i = 0; i < outWave.length; i++) {
    const a = (i / outWave.length) * Math.PI * 2;
    outWave[i] =
      Math.sin(a * 3 + phase) * bass * 0.55 +
      Math.cos(a * 6 - phase * 1.4) * mid * 0.35 +
      Math.sin(a * 11 + phase * 1.9) * treble * 0.22;
  }

  const energy = Math.min(1, bass * 0.55 + mid * 0.3 + treble * 0.15);
  return {
    bass,
    mid,
    treble,
    beatImpulse,
    energy,
    hasLiveSignal: true,
    isPreloaded: false,
    bins: outBins,
    wave: outWave,
  };
}

export interface SpectrumFrame {
  bass: number;
  mid: number;
  treble: number;
  beatImpulse: number;
  energy: number;
  hasLiveSignal: boolean;
  isPreloaded: boolean;
  bins: Float32Array;
  wave: Float32Array;
}

export function createSpectrumBuffers(binCount = 64, waveCount = 128) {
  return {
    bins: new Float32Array(binCount),
    wave: new Float32Array(waveCount),
  };
}

/**
 * Samples preloaded 60 FPS keyframe data cleanly by song timestamp (zero live FFT overhead).
 */
export function samplePreloadedAnimation(
  anim: BeatAnimationTrack,
  currentTime: number,
  isPlaying: boolean,
  outBins: Float32Array,
  outWave: Float32Array
): SpectrumFrame {
  if (!isPlaying || anim.frameCount === 0) {
    outBins.fill(0);
    outWave.fill(0);
    return {
      bass: 0,
      mid: 0,
      treble: 0,
      beatImpulse: 0,
      energy: 0,
      hasLiveSignal: false,
      isPreloaded: true,
      bins: outBins,
      wave: outWave,
    };
  }

  const exactFrame = Math.max(
    0,
    Math.min(anim.frameCount - 1, currentTime * anim.fps)
  );
  const f0 = Math.floor(exactFrame);
  const f1 = Math.min(anim.frameCount - 1, f0 + 1);
  const frac = exactFrame - f0;

  const i0 = f0 * anim.stride;
  const i1 = f1 * anim.stride;
  const d = anim.data;
  const inv255 = 1 / 255;

  const bass = ((d[i0] + (d[i1] - d[i0]) * frac) * inv255) * 1.1;
  const mid = ((d[i0 + 1] + (d[i1 + 1] - d[i0 + 1]) * frac) * inv255) * 1.08;
  const treble = ((d[i0 + 2] + (d[i1 + 2] - d[i0 + 2]) * frac) * inv255) * 1.12;
  const beatImpulse = (d[i0 + 3] + (d[i1 + 3] - d[i0 + 3]) * frac) * inv255 * 1.45;

  const b0 = (d[i0 + 4] + (d[i1 + 4] - d[i0 + 4]) * frac) * inv255;
  const b1 = (d[i0 + 5] + (d[i1 + 5] - d[i0 + 5]) * frac) * inv255;
  const b2 = (d[i0 + 6] + (d[i1 + 6] - d[i0 + 6]) * frac) * inv255;
  const b3 = (d[i0 + 7] + (d[i1 + 7] - d[i0 + 7]) * frac) * inv255;

  // Populate radial spectrum bins & time wave curve smoothly from pre-baked bands + beat impulse
  const phase = currentTime * 7.5;
  for (let i = 0; i < outBins.length; i++) {
    const t = i / outBins.length;
    const harmonic = 0.5 + 0.5 * Math.sin(t * Math.PI * 6 + phase);
    const harmonic2 = 0.5 + 0.5 * Math.cos(t * Math.PI * 10 - phase * 1.3);
    const bandBlend =
      t < 0.25
        ? bass * 0.7 + b0 * 0.45
        : t < 0.5
        ? mid * 0.65 + b1 * 0.45
        : t < 0.75
        ? b2 * 0.55 + treble * 0.5
        : b3 * 0.5 + treble * 0.6;
    outBins[i] = Math.min(
      1.15,
      bandBlend * (0.62 + 0.38 * harmonic) + beatImpulse * 0.24 * harmonic2
    );
  }

  for (let i = 0; i < outWave.length; i++) {
    const t = (i / outWave.length) * Math.PI * 2;
    outWave[i] =
      Math.sin(t * 3 + phase) * bass * 0.7 +
      Math.cos(t * 7 - phase * 1.5) * mid * 0.45 +
      Math.sin(t * 13 + phase * 2.1) * treble * 0.3;
  }

  const energy = Math.min(1.2, bass * 0.55 + mid * 0.3 + treble * 0.15);
  return {
    bass,
    mid,
    treble,
    beatImpulse,
    energy,
    hasLiveSignal: true,
    isPreloaded: true,
    bins: outBins,
    wave: outWave,
  };
}

/**
 * Fallback real-time sampler if a track has not finished preloading yet.
 */
export function sampleAudioSpectrum(
  bundle: AudioAnalyserBundle | null,
  isPlaying: boolean,
  outBins: Float32Array,
  outWave: Float32Array
): SpectrumFrame {
  let bass = 0;
  let mid = 0;
  let treble = 0;
  let hasLiveSignal = false;

  if (bundle && isPlaying) {
    if (bundle.context.state === 'suspended') {
      bundle.context.resume().catch(() => {});
    }

    bundle.analyser.getByteFrequencyData(bundle.freqData);
    bundle.analyser.getByteTimeDomainData(bundle.timeData);

    const fLen = bundle.freqData.length;
    let totalSum = 0;
    for (let i = 0; i < fLen; i++) {
      totalSum += bundle.freqData[i];
    }

    if (totalSum > 4) {
      hasLiveSignal = true;

      const vol = bundle.audioEl.muted ? 1 : Math.max(0.22, bundle.audioEl.volume || 1);
      const gainBoost = Math.min(2.6, 1 / Math.pow(vol, 0.72));

      const bassCount = Math.min(5, fLen);
      let bSum = 0;
      let bPeak = 0;
      for (let i = 0; i < bassCount; i++) {
        const v = bundle.freqData[i];
        bSum += v;
        if (v > bPeak) bPeak = v;
      }
      const rawBass = (bSum / (bassCount * 255)) * 0.55 + (bPeak / 255) * 0.45;
      bass = Math.min(1.25, Math.pow(Math.min(1, rawBass * gainBoost), 0.82) * 1.15);

      const midStart = Math.min(5, fLen);
      const midEnd = Math.min(29, fLen);
      let mSum = 0;
      for (let i = midStart; i < midEnd; i++) mSum += bundle.freqData[i];
      const rawMid = midEnd > midStart ? mSum / ((midEnd - midStart) * 255) : 0;
      mid = Math.min(1.15, Math.pow(Math.min(1, rawMid * gainBoost * 1.12), 0.78));

      const trebStart = Math.min(29, fLen);
      const trebEnd = Math.min(96, fLen);
      let tSum = 0;
      for (let i = trebStart; i < trebEnd; i++) tSum += bundle.freqData[i];
      const rawTreb = trebEnd > trebStart ? tSum / ((trebEnd - trebStart) * 255) : 0;
      treble = Math.min(1.1, Math.pow(Math.min(1, rawTreb * gainBoost * 1.25), 0.75));

      const maxUsableBin = Math.min(fLen, 128);
      for (let i = 0; i < outBins.length; i++) {
        const t = i / outBins.length;
        const curvedIdx = Math.min(
          maxUsableBin - 1,
          Math.floor(Math.pow(t, 1.35) * maxUsableBin)
        );
        const raw = (bundle.freqData[curvedIdx] / 255) * gainBoost;
        outBins[i] = Math.min(1.2, Math.pow(Math.min(1, raw), 0.72));
      }

      const tLen = bundle.timeData.length;
      for (let i = 0; i < outWave.length; i++) {
        const idx = Math.floor((i / outWave.length) * tLen);
        const normWave = ((bundle.timeData[idx] - 128) / 128) * gainBoost;
        outWave[i] = Math.max(-1.4, Math.min(1.4, normWave));
      }
    }
  }

  if (!hasLiveSignal) {
    outBins.fill(0);
    outWave.fill(0);
  }

  const energy = Math.min(1.2, bass * 0.58 + mid * 0.28 + treble * 0.14);
  return {
    bass,
    mid,
    treble,
    beatImpulse: 0,
    energy,
    hasLiveSignal,
    isPreloaded: false,
    bins: outBins,
    wave: outWave,
  };
}
