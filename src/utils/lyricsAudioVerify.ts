import type { LyricLine, LyricRecord, LyricWord, TrackRecord } from '../types/music';
import { decodeAudioForWorker } from './audioVisualizer';

export const VERIFY_FRAME_MS = 50;
export const VERIFY_MAX_OFFSET_SEARCH_MS = 10000;
const DRIFT_SEARCH_RADIUS_MS = 3500;
const LINE_WINDOW_FALLBACK_SEC = 2.8;
const SILENT_LINE_THRESHOLD = 0.22;
const EARLY_LATE_MIN_SHIFT_MS = 280;
const UNMATCHED_GAP_MIN_SEC = 8;

export interface VocalEnvelope {
  duration: number;
  frameMs: number;
  frameCount: number;
  vocalEnergy: Float32Array;
  vocalOnset: Float32Array;
  fullEnergy: Float32Array;
  vocalActive: Uint8Array;
  firstVocalSec: number | null;
  lastVocalSec: number | null;
  vocalCoverageRatio: number;
  isEffectivelySilent: boolean;
}

export type LineCheckStatus = 'aligned' | 'early' | 'late' | 'silent' | 'out_of_bounds';

export interface LineAudioCheck {
  lineId: string;
  index: number;
  text: string;
  lyricStartSec: number;
  lyricEndSec: number;
  effectiveStartSec: number;
  effectiveEndSec: number;
  status: LineCheckStatus;
  vocalScore: number;
  localShiftMs: number | null;
}

export interface UnmatchedVocalGap {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export type AudioCheckVerdict = 'good' | 'offset' | 'drift' | 'mismatch' | 'plain';
export type MetadataMatchStatus = 'match' | 'partial' | 'mismatch' | 'unknown';

export interface LyricsAudioCheckReport {
  trackId: string;
  audioDurationSec: number;
  currentOffsetMs: number;
  suggestedOffsetMs: number;
  offsetDeltaMs: number;
  driftMs: number | null;
  overallScore: number;
  currentSyncScore: number;
  suggestedSyncScore: number;
  structureMatchScore: number;
  vocalLineCoveragePct: number;
  metadataMatch: MetadataMatchStatus;
  metadataNote: string | null;
  firstVocalSec: number | null;
  firstLyricSec: number | null;
  introDeltaMs: number | null;
  outOfBoundsCount: number;
  silentLineCount: number;
  alignedLineCount: number;
  shiftedLineCount: number;
  unmatchedVocalGaps: UnmatchedVocalGap[];
  verdict: AudioCheckVerdict;
  headline: string;
  summary: string;
  envelope: VocalEnvelope;
  lineChecks: LineAudioCheck[];
  suggestedLineChecks: LineAudioCheck[];
  analyzedAt: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function percentile(sorted: Float32Array, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp(Math.floor((sorted.length - 1) * p), 0, sorted.length - 1);
  return sorted[idx];
}

function smoothMovingAvg(src: Float32Array, radius: number): Float32Array {
  const n = src.length;
  if (radius <= 0 || n === 0) return src.slice();
  const out = new Float32Array(n);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + src[i];
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - radius);
    const b = Math.min(n - 1, i + radius);
    out[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1);
  }
  return out;
}

function normalizeTextTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\((?:feat|ft|with|prod|remaster(?:ed)?|official|audio|video|lyric(?:s)?)[^)]*\)/gi, ' ')
    .replace(/\[(?:feat|ft|with|prod|remaster(?:ed)?|official|audio|video|lyric(?:s)?)[^\]]*\]/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !/^(the|and|for|from|feat|ft|mix|edit|ver|version|remastered)$/.test(tok));
}

function tokenOverlapScore(a: string, b: string): number {
  const ta = normalizeTextTokens(a);
  const tb = normalizeTextTokens(b);
  if (ta.length === 0 || tb.length === 0) return -1;
  const setB = new Set(tb);
  let hits = 0;
  for (const tok of ta) {
    if (setB.has(tok)) hits++;
  }
  return hits / Math.min(ta.length, tb.length);
}

export function evaluateLyricMetadataMatch(
  track: Pick<TrackRecord, 'title' | 'artist'>,
  lyric: Pick<LyricRecord, 'metadata'>
): { status: MetadataMatchStatus; note: string | null } {
  const metaTitle = lyric.metadata?.title?.trim() || '';
  const metaArtist = lyric.metadata?.artist?.trim() || '';
  if (!metaTitle && !metaArtist) {
    return { status: 'unknown', note: null };
  }

  const titleScore = metaTitle ? tokenOverlapScore(track.title, metaTitle) : -1;
  const artistScore =
    metaArtist && !/^unknown(\s+artist)?$/i.test(track.artist.trim())
      ? tokenOverlapScore(track.artist, metaArtist)
      : -1;

  const scores = [titleScore, artistScore].filter((s) => s >= 0);
  if (scores.length === 0) {
    return { status: 'unknown', note: null };
  }

  const labelParts: string[] = [];
  if (metaTitle) labelParts.push(`"${metaTitle}"`);
  if (metaArtist) labelParts.push(`by ${metaArtist}`);
  const metaLabel = labelParts.join(' ');

  if (titleScore === 0 && (artistScore <= 0.25 || artistScore === -1)) {
    return {
      status: 'mismatch',
      note: `Lyric file header lists ${metaLabel}.`,
    };
  }
  if (titleScore === 0 && artistScore >= 0.5) {
    return {
      status: 'partial',
      note: `Same artist, but lyric header title is ${metaLabel}.`,
    };
  }
  if (artistScore === 0 && titleScore >= 0.5) {
    return {
      status: 'partial',
      note: `Same title, but lyric header lists ${metaLabel}.`,
    };
  }
  const avg = scores.reduce((acc, s) => acc + s, 0) / scores.length;
  if (avg >= 0.6) {
    return {
      status: 'match',
      note: `Lyric header matches ${metaLabel}.`,
    };
  }
  return {
    status: 'partial',
    note: `Partial header match: ${metaLabel}.`,
  };
}

/**
 * Pure PCM DSP extractor: isolates vocal-band energy (300Hz–3400Hz) with optional
 * stereo center-channel weighting so hard-panned instruments are attenuated.
 */
export function extractVocalEnvelopeFromPcm(
  ch0: Float32Array,
  ch1: Float32Array | null,
  sampleRate: number,
  explicitDuration?: number
): VocalEnvelope {
  const totalSamples = ch0.length;
  const safeSr = Math.max(8000, sampleRate || 44100);
  const duration =
    typeof explicitDuration === 'number' && Number.isFinite(explicitDuration) && explicitDuration > 0
      ? explicitDuration
      : totalSamples / safeSr;

  const samplesPerFrame = Math.max(1, Math.round((safeSr * VERIFY_FRAME_MS) / 1000));
  const frameCount = Math.max(1, Math.ceil(totalSamples / samplesPerFrame));

  const rawFull = new Float32Array(frameCount);
  const rawMidVocal = new Float32Array(frameCount);
  const rawSideVocal = new Float32Array(frameCount);

  // First-order bandpass cascade tuned for human vocal fundamentals & formants (300–3400 Hz)
  const hpAlpha = 1 / (1 + (2 * Math.PI * 300) / safeSr);
  const lpAlpha = 1 - Math.exp((-2 * Math.PI * 3400) / safeSr);

  let midHp = 0;
  let midPrev = 0;
  let midLp = 0;

  let sideHp = 0;
  let sidePrev = 0;
  let sideLp = 0;

  let maxFullRms = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * samplesPerFrame;
    const end = Math.min(totalSamples, start + samplesPerFrame);
    const len = Math.max(1, end - start);

    let fullSq = 0;
    let midVocalSq = 0;
    let sideVocalSq = 0;

    for (let i = start; i < end; i++) {
      const l = ch0[i];
      const r = ch1 ? ch1[i] : l;
      const mid = ch1 ? (l + r) * 0.5 : l;
      const side = ch1 ? (l - r) * 0.5 : 0;

      fullSq += mid * mid;

      midHp = hpAlpha * (midHp + mid - midPrev);
      midPrev = mid;
      midLp += lpAlpha * (midHp - midLp);
      midVocalSq += midLp * midLp;

      if (ch1) {
        sideHp = hpAlpha * (sideHp + side - sidePrev);
        sidePrev = side;
        sideLp += lpAlpha * (sideHp - sideLp);
        sideVocalSq += sideLp * sideLp;
      }
    }

    const fullRms = Math.sqrt(fullSq / len);
    rawFull[f] = fullRms;
    rawMidVocal[f] = Math.sqrt(midVocalSq / len);
    rawSideVocal[f] = ch1 ? Math.sqrt(sideVocalSq / len) : 0;
    if (fullRms > maxFullRms) maxFullRms = fullRms;
  }

  const isEffectivelySilent = maxFullRms < 1e-4;
  if (isEffectivelySilent) {
    return {
      duration,
      frameMs: VERIFY_FRAME_MS,
      frameCount,
      vocalEnergy: new Float32Array(frameCount),
      vocalOnset: new Float32Array(frameCount),
      fullEnergy: new Float32Array(frameCount),
      vocalActive: new Uint8Array(frameCount),
      firstVocalSec: null,
      lastVocalSec: null,
      vocalCoverageRatio: 0,
      isEffectivelySilent: true,
    };
  }

  // Decide whether stereo side subtraction actually helps (avoid erasing intentionally wide vocals)
  let useSideSubtraction = false;
  if (ch1) {
    let midTotal = 0;
    let sideTotal = 0;
    for (let f = 0; f < frameCount; f++) {
      midTotal += rawMidVocal[f];
      sideTotal += rawSideVocal[f];
    }
    if (midTotal > sideTotal * 1.15 && sideTotal > 1e-4) {
      useSideSubtraction = true;
    }
  }

  const rawVocal = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    rawVocal[f] = useSideSubtraction
      ? Math.max(rawMidVocal[f] * 0.25, rawMidVocal[f] - 0.38 * rawSideVocal[f])
      : rawMidVocal[f];
  }

  const smoothedVocal = smoothMovingAvg(rawVocal, 1);
  const smoothedFull = smoothMovingAvg(rawFull, 1);

  const sortedVocal = smoothedVocal.slice().sort();
  const sortedFull = smoothedFull.slice().sort();

  const vFloor = percentile(sortedVocal, 0.18) * 0.85;
  const vCeil = Math.max(vFloor + 0.0008, percentile(sortedVocal, 0.92));
  const fCeil = Math.max(0.0008, percentile(sortedFull, 0.95));

  const vocalEnergy = new Float32Array(frameCount);
  const fullEnergy = new Float32Array(frameCount);
  const vocalOnset = new Float32Array(frameCount);

  let maxOnset = 0.0001;
  for (let f = 0; f < frameCount; f++) {
    const vNorm = clamp((smoothedVocal[f] - vFloor) / (vCeil - vFloor), 0, 1);
    const fNorm = clamp(smoothedFull[f] / fCeil, 0, 1);
    vocalEnergy[f] = Math.pow(vNorm, 0.85);
    fullEnergy[f] = Math.pow(fNorm, 0.85);

    const prev = f >= 2 ? vocalEnergy[f - 2] : 0;
    const rise = Math.max(0, vocalEnergy[f] - prev);
    vocalOnset[f] = rise;
    if (rise > maxOnset) maxOnset = rise;
  }

  for (let f = 0; f < frameCount; f++) {
    vocalOnset[f] = clamp(vocalOnset[f] / (maxOnset * 0.72), 0, 1);
  }

  // Adaptive activity mask with gentle hysteresis and short-gap bridging (200ms)
  const vocalActive = new Uint8Array(frameCount);
  const activeThreshold = 0.25;
  const holdThreshold = 0.18;
  let inActive = false;
  for (let f = 0; f < frameCount; f++) {
    const v = vocalEnergy[f];
    if (!inActive && v >= activeThreshold) inActive = true;
    else if (inActive && v < holdThreshold) inActive = false;
    vocalActive[f] = inActive ? 1 : 0;
  }

  // Bridge tiny <= 200ms dips (4 frames) inside sustained sung phrases
  const maxBridgeFrames = 4;
  let gapStart = -1;
  for (let f = 0; f < frameCount; f++) {
    if (vocalActive[f] === 0) {
      if (gapStart < 0) gapStart = f;
    } else if (gapStart >= 0) {
      const gapLen = f - gapStart;
      if (gapStart > 0 && gapLen <= maxBridgeFrames) {
        for (let g = gapStart; g < f; g++) vocalActive[g] = 1;
      }
      gapStart = -1;
    }
  }

  let activeCount = 0;
  let firstVocalIdx = -1;
  let lastVocalIdx = -1;
  for (let f = 0; f < frameCount; f++) {
    if (vocalActive[f] === 1) {
      activeCount++;
      if (firstVocalIdx < 0) firstVocalIdx = f;
      lastVocalIdx = f;
    }
  }

  return {
    duration,
    frameMs: VERIFY_FRAME_MS,
    frameCount,
    vocalEnergy,
    vocalOnset,
    fullEnergy,
    vocalActive,
    firstVocalSec: firstVocalIdx >= 0 ? (firstVocalIdx * VERIFY_FRAME_MS) / 1000 : null,
    lastVocalSec: lastVocalIdx >= 0 ? ((lastVocalIdx + 1) * VERIFY_FRAME_MS) / 1000 : null,
    vocalCoverageRatio: activeCount / frameCount,
    isEffectivelySilent: false,
  };
}

function getTimedLines(lines: LyricLine[], audioDurationSec: number): Array<{
  line: LyricLine;
  index: number;
  startSec: number;
  endSec: number;
}> {
  const timed: Array<{ line: LyricLine; index: number; startSec: number; endSec: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.text.trim() || line.startTime < 0) continue;
    const nextStart =
      i + 1 < lines.length && lines[i + 1].startTime > line.startTime
        ? lines[i + 1].startTime
        : line.startTime + LINE_WINDOW_FALLBACK_SEC;
    const rawEnd =
      line.endTime > line.startTime + 0.15
        ? line.endTime
        : Math.min(nextStart, line.startTime + LINE_WINDOW_FALLBACK_SEC);
    const clampedEnd = Math.max(line.startTime + 0.2, Math.min(rawEnd, audioDurationSec + 60));
    timed.push({ line, index: i, startSec: line.startTime, endSec: clampedEnd });
  }
  return timed;
}

function scoreShift(
  envelope: VocalEnvelope,
  timedLines: Array<{ startSec: number; endSec: number }>,
  shiftFrames: number,
  rangeStartFrame = 0,
  rangeEndFrame = envelope.frameCount
): number {
  const frameSec = envelope.frameMs / 1000;
  const n = envelope.frameCount;
  const vEnergy = envelope.vocalEnergy;
  const vOnset = envelope.vocalOnset;
  const vActive = envelope.vocalActive;

  let activeEnergySum = 0;
  let activeHitSum = 0;
  let activeCount = 0;
  let onsetSum = 0;
  let onsetCount = 0;
  let gapEnergySum = 0;
  let gapCount = 0;

  let prevEndFrame = rangeStartFrame;

  for (let i = 0; i < timedLines.length; i++) {
    const sF = Math.round(timedLines[i].startSec / frameSec) + shiftFrames;
    const eF = Math.round(timedLines[i].endSec / frameSec) + shiftFrames;

    if (eF < rangeStartFrame || sF >= rangeEndFrame) continue;

    // Score vocal energy in gaps >= 1.2s between lines (should be lower than sung lines)
    if (sF - prevEndFrame >= 24) {
      const gA = Math.max(rangeStartFrame, prevEndFrame + 4);
      const gB = Math.min(rangeEndFrame, sF - 4);
      for (let f = gA; f < gB; f++) {
        gapEnergySum += vEnergy[f];
        gapCount++;
      }
    }

    const a = Math.max(rangeStartFrame, Math.max(0, sF));
    const b = Math.min(rangeEndFrame, Math.min(n, eF));
    for (let f = a; f < b; f++) {
      activeEnergySum += vEnergy[f];
      activeHitSum += vActive[f];
      activeCount++;
    }

    // Check vocal onset lock right around the start of the line (±150ms = ±3 frames)
    if (sF >= rangeStartFrame && sF < rangeEndFrame) {
      let bestLocalOnset = 0;
      const oA = Math.max(0, sF - 2);
      const oB = Math.min(n - 1, sF + 2);
      for (let f = oA; f <= oB; f++) {
        const distPenalty = f === sF ? 1 : Math.abs(f - sF) === 1 ? 0.85 : 0.65;
        const val = vOnset[f] * distPenalty;
        if (val > bestLocalOnset) bestLocalOnset = val;
      }
      onsetSum += bestLocalOnset;
      onsetCount++;
    }

    if (eF > prevEndFrame) prevEndFrame = eF;
  }

  // Trailing instrumental/outro gap after last line
  if (rangeEndFrame - prevEndFrame >= 36 && prevEndFrame > rangeStartFrame) {
    const gA = Math.max(rangeStartFrame, prevEndFrame + 4);
    for (let f = gA; f < rangeEndFrame; f++) {
      gapEnergySum += vEnergy[f];
      gapCount++;
    }
  }

  if (activeCount === 0) return -1;

  const meanActiveEnergy = activeEnergySum / activeCount;
  const meanActiveHit = activeHitSum / activeCount;
  const meanOnset = onsetCount > 0 ? onsetSum / onsetCount : 0;
  const meanGapEnergy = gapCount > 0 ? gapEnergySum / gapCount : 0.35;

  // Reward strong vocal energy & onset lock during lines, and contrast against quiet gaps
  const contrast = meanActiveEnergy - meanGapEnergy;
  return meanActiveEnergy * 0.44 + meanActiveHit * 0.24 + meanOnset * 0.24 + contrast * 0.42;
}

function findLocalLineShiftMs(
  envelope: VocalEnvelope,
  effStartSec: number,
  maxRadiusMs = 1500
): number | null {
  const frameSec = envelope.frameMs / 1000;
  const startF = Math.round(effStartSec / frameSec);
  const radF = Math.round(maxRadiusMs / envelope.frameMs);
  const n = envelope.frameCount;
  if (startF < 0 || startF >= n) return null;

  let bestF = startF;
  let bestStrength = 0;

  // Look for nearest rising vocal onset peak inside search radius
  const lo = Math.max(0, startF - radF);
  const hi = Math.min(n - 1, startF + radF);
  for (let f = lo; f <= hi; f++) {
    const dist = Math.abs(f - startF);
    const proximity = 1 - (dist / (radF + 1)) * 0.25;
    const strength = (envelope.vocalOnset[f] * 0.72 + envelope.vocalEnergy[f] * 0.28) * proximity;
    if (strength > bestStrength) {
      bestStrength = strength;
      bestF = f;
    }
  }

  if (bestStrength < 0.26) return null;
  const shiftMs = (bestF - startF) * envelope.frameMs;
  if (Math.abs(shiftMs) < EARLY_LATE_MIN_SHIFT_MS) return null;
  return shiftMs;
}

function evaluateLinesAtOffset(
  envelope: VocalEnvelope,
  timedLines: Array<{ line: LyricLine; index: number; startSec: number; endSec: number }>,
  offsetMs: number
): LineAudioCheck[] {
  const frameSec = envelope.frameMs / 1000;
  const offsetSec = offsetMs / 1000;
  const n = envelope.frameCount;

  return timedLines.map(({ line, index, startSec, endSec }) => {
    const effectiveStartSec = startSec + offsetSec;
    const effectiveEndSec = endSec + offsetSec;

    if (effectiveStartSec < -0.5 || effectiveStartSec >= envelope.duration - 0.1) {
      return {
        lineId: line.id,
        index,
        text: line.text,
        lyricStartSec: startSec,
        lyricEndSec: endSec,
        effectiveStartSec,
        effectiveEndSec,
        status: 'out_of_bounds',
        vocalScore: 0,
        localShiftMs: null,
      };
    }

    const a = clamp(Math.floor(effectiveStartSec / frameSec), 0, n - 1);
    const b = clamp(Math.ceil(effectiveEndSec / frameSec), a + 1, n);
    let energySum = 0;
    let maxEnergy = 0;
    for (let f = a; f < b; f++) {
      const v = envelope.vocalEnergy[f];
      energySum += v;
      if (v > maxEnergy) maxEnergy = v;
    }
    const meanEnergy = energySum / Math.max(1, b - a);
    const vocalScore = clamp(meanEnergy * 0.72 + maxEnergy * 0.28, 0, 1);

    if (vocalScore < SILENT_LINE_THRESHOLD) {
      const localShiftMs = findLocalLineShiftMs(envelope, effectiveStartSec, 1800);
      return {
        lineId: line.id,
        index,
        text: line.text,
        lyricStartSec: startSec,
        lyricEndSec: endSec,
        effectiveStartSec,
        effectiveEndSec,
        status: 'silent',
        vocalScore,
        localShiftMs,
      };
    }

    const localShiftMs = findLocalLineShiftMs(envelope, effectiveStartSec, 1200);
    // If vocal onset peaks significantly AFTER the line started -> lyric appears early
    // If vocal onset peaked significantly BEFORE the line started -> lyric appears late
    if (localShiftMs !== null && localShiftMs > EARLY_LATE_MIN_SHIFT_MS) {
      return {
        lineId: line.id,
        index,
        text: line.text,
        lyricStartSec: startSec,
        lyricEndSec: endSec,
        effectiveStartSec,
        effectiveEndSec,
        status: 'early',
        vocalScore,
        localShiftMs,
      };
    }
    if (localShiftMs !== null && localShiftMs < -EARLY_LATE_MIN_SHIFT_MS) {
      return {
        lineId: line.id,
        index,
        text: line.text,
        lyricStartSec: startSec,
        lyricEndSec: endSec,
        effectiveStartSec,
        effectiveEndSec,
        status: 'late',
        vocalScore,
        localShiftMs,
      };
    }

    return {
      lineId: line.id,
      index,
      text: line.text,
      lyricStartSec: startSec,
      lyricEndSec: endSec,
      effectiveStartSec,
      effectiveEndSec,
      status: 'aligned',
      vocalScore,
      localShiftMs: null,
    };
  });
}

function findUnmatchedVocalGaps(
  envelope: VocalEnvelope,
  lineChecks: LineAudioCheck[]
): UnmatchedVocalGap[] {
  const frameSec = envelope.frameMs / 1000;
  const covered = new Uint8Array(envelope.frameCount);

  for (const lc of lineChecks) {
    if (lc.status === 'out_of_bounds') continue;
    const a = clamp(Math.floor((lc.effectiveStartSec - 0.5) / frameSec), 0, envelope.frameCount - 1);
    const b = clamp(Math.ceil((lc.effectiveEndSec + 0.5) / frameSec), a + 1, envelope.frameCount);
    for (let f = a; f < b; f++) covered[f] = 1;
  }

  const gaps: UnmatchedVocalGap[] = [];
  let startF = -1;
  let activeInGap = 0;

  for (let f = 0; f <= envelope.frameCount; f++) {
    const isUnmatched = f < envelope.frameCount && covered[f] === 0;
    if (isUnmatched) {
      if (startF < 0) {
        startF = f;
        activeInGap = 0;
      }
      if (envelope.vocalActive[f] === 1) activeInGap++;
    } else if (startF >= 0) {
      const len = f - startF;
      const dur = len * frameSec;
      const activeRatio = activeInGap / Math.max(1, len);
      if (dur >= UNMATCHED_GAP_MIN_SEC && activeRatio >= 0.45) {
        gaps.push({
          startSec: startF * frameSec,
          endSec: f * frameSec,
          durationSec: dur,
        });
      }
      startF = -1;
      activeInGap = 0;
    }
  }

  return gaps;
}

function formatOffsetShort(ms: number): string {
  const rounded = Math.round(ms / 50) * 50;
  if (rounded === 0) return '0 ms';
  if (Math.abs(rounded) >= 1000) {
    const sec = (rounded / 1000).toFixed(2).replace(/\.00$/, '');
    return `${rounded > 0 ? '+' : ''}${sec}s`;
  }
  return `${rounded > 0 ? '+' : ''}${rounded} ms`;
}

/**
 * Runs complete offline verification comparing a track's vocal-band envelope
 * against its lyric timestamps, duration, structure, and metadata headers.
 */
export function verifyLyricsAgainstEnvelope(
  track: Pick<TrackRecord, 'id' | 'title' | 'artist' | 'duration'>,
  lyric: LyricRecord,
  envelope: VocalEnvelope
): LyricsAudioCheckReport {
  const audioDurationSec = envelope.duration > 0 ? envelope.duration : track.duration;
  const currentOffsetMs = Math.round((lyric.offsetMs || 0) / 50) * 50;
  const metaCheck = evaluateLyricMetadataMatch(track, lyric);
  const timedLines = getTimedLines(lyric.lines, audioDurationSec);

  if (lyric.syncMode === 'plain' || timedLines.length === 0) {
    const hasVocals = !envelope.isEffectivelySilent && envelope.vocalCoverageRatio > 0.08;
    const overallScore =
      metaCheck.status === 'mismatch'
        ? 25
        : hasVocals
        ? metaCheck.status === 'match'
          ? 72
          : 60
        : 45;
    return {
      trackId: track.id,
      audioDurationSec,
      currentOffsetMs: 0,
      suggestedOffsetMs: 0,
      offsetDeltaMs: 0,
      driftMs: null,
      overallScore,
      currentSyncScore: 0,
      suggestedSyncScore: 0,
      structureMatchScore: overallScore,
      vocalLineCoveragePct: 0,
      metadataMatch: metaCheck.status,
      metadataNote: metaCheck.note,
      firstVocalSec: envelope.firstVocalSec,
      firstLyricSec: null,
      introDeltaMs: null,
      outOfBoundsCount: 0,
      silentLineCount: 0,
      alignedLineCount: 0,
      shiftedLineCount: 0,
      unmatchedVocalGaps: [],
      verdict: metaCheck.status === 'mismatch' ? 'mismatch' : 'plain',
      headline:
        metaCheck.status === 'mismatch'
          ? 'Lyric header may be a different song'
          : 'Unsynced lyrics — audio vocal guide ready',
      summary:
        envelope.firstVocalSec !== null
          ? `Detected vocals starting around ${envelope.firstVocalSec.toFixed(1)}s (${Math.round(
              envelope.vocalCoverageRatio * 100
            )}% active). Open Sync Editor or Versions to add timestamps.`
          : 'No clear timestamps to verify yet. Open Sync Editor or Versions to use synced lyrics.',
      envelope,
      lineChecks: [],
      suggestedLineChecks: [],
      analyzedAt: Date.now(),
    };
  }

  if (envelope.isEffectivelySilent) {
    const lineChecks = evaluateLinesAtOffset(envelope, timedLines, currentOffsetMs);
    return {
      trackId: track.id,
      audioDurationSec,
      currentOffsetMs,
      suggestedOffsetMs: currentOffsetMs,
      offsetDeltaMs: 0,
      driftMs: null,
      overallScore: 20,
      currentSyncScore: 0,
      suggestedSyncScore: 0,
      structureMatchScore: 0,
      vocalLineCoveragePct: 0,
      metadataMatch: metaCheck.status,
      metadataNote: metaCheck.note,
      firstVocalSec: null,
      firstLyricSec: timedLines[0]?.startSec ?? null,
      introDeltaMs: null,
      outOfBoundsCount: lineChecks.filter((l) => l.status === 'out_of_bounds').length,
      silentLineCount: lineChecks.filter((l) => l.status === 'silent').length,
      alignedLineCount: 0,
      shiftedLineCount: 0,
      unmatchedVocalGaps: [],
      verdict: 'mismatch',
      headline: 'Audio track appears silent',
      summary: 'No vocal or instrumental signal was detected in the decoded audio file.',
      envelope,
      lineChecks,
      suggestedLineChecks: lineChecks,
      analyzedAt: Date.now(),
    };
  }

  // 1. Global offset cross-correlation search across [-10s, +10s] at 50ms resolution
  const maxShiftFrames = Math.round(VERIFY_MAX_OFFSET_SEARCH_MS / envelope.frameMs);
  const currentShiftFrames = clamp(
    Math.round(currentOffsetMs / envelope.frameMs),
    -maxShiftFrames,
    maxShiftFrames
  );

  let bestShiftFrames = currentShiftFrames;
  let bestScore = -Infinity;
  let currentScore = -Infinity;
  const allScores: number[] = [];

  for (let s = -maxShiftFrames; s <= maxShiftFrames; s++) {
    const sc = scoreShift(envelope, timedLines, s);
    allScores.push(sc);
    if (sc > bestScore) {
      bestScore = sc;
      bestShiftFrames = s;
    }
    if (s === currentShiftFrames) {
      currentScore = sc;
    }
  }

  if (!Number.isFinite(currentScore)) {
    currentScore = scoreShift(envelope, timedLines, currentShiftFrames);
  }

  // Compute null baseline (average score for shifts far away from best shift)
  let farSum = 0;
  let farCount = 0;
  const farMinFrames = Math.round(2500 / envelope.frameMs);
  for (let idx = 0; idx < allScores.length; idx++) {
    const s = idx - maxShiftFrames;
    if (Math.abs(s - bestShiftFrames) >= farMinFrames) {
      farSum += allScores[idx];
      farCount++;
    }
  }
  const nullBaseline = farCount > 0 ? farSum / farCount : 0;
  const peakLift = bestScore - nullBaseline;

  const suggestedOffsetMs = bestShiftFrames * envelope.frameMs;
  const offsetDeltaMs = suggestedOffsetMs - currentOffsetMs;

  // 2. Half-track drift check to detect tempo/edit mismatches (radio edit vs album version, sped up, etc.)
  let driftMs: number | null = null;
  if (timedLines.length >= 6 && audioDurationSec >= 45) {
    const midFrame = Math.floor(envelope.frameCount / 2);
    const half1Lines = timedLines.filter(
      (l) => l.startSec + suggestedOffsetMs / 1000 < audioDurationSec * 0.52
    );
    const half2Lines = timedLines.filter(
      (l) => l.startSec + suggestedOffsetMs / 1000 >= audioDurationSec * 0.48
    );

    if (half1Lines.length >= 3 && half2Lines.length >= 3) {
      const driftRadF = Math.round(DRIFT_SEARCH_RADIUS_MS / envelope.frameMs);
      let h1Best = bestShiftFrames;
      let h1BestScore = -Infinity;
      let h2Best = bestShiftFrames;
      let h2BestScore = -Infinity;

      for (let d = -driftRadF; d <= driftRadF; d++) {
        const s = bestShiftFrames + d;
        const sc1 = scoreShift(envelope, half1Lines, s, 0, midFrame);
        if (sc1 > h1BestScore) {
          h1BestScore = sc1;
          h1Best = s;
        }
        const sc2 = scoreShift(envelope, half2Lines, s, midFrame, envelope.frameCount);
        if (sc2 > h2BestScore) {
          h2BestScore = sc2;
          h2Best = s;
        }
      }

      driftMs = (h2Best - h1Best) * envelope.frameMs;
    }
  }

  // 3. Detailed per-line checks at both current offset and suggested offset
  const lineChecks = evaluateLinesAtOffset(envelope, timedLines, currentOffsetMs);
  const suggestedLineChecks = evaluateLinesAtOffset(envelope, timedLines, suggestedOffsetMs);

  const alignedLineCount = lineChecks.filter((l) => l.status === 'aligned').length;
  const silentLineCount = lineChecks.filter((l) => l.status === 'silent').length;
  const outOfBoundsCount = lineChecks.filter((l) => l.status === 'out_of_bounds').length;
  const shiftedLineCount = lineChecks.filter(
    (l) => l.status === 'early' || l.status === 'late'
  ).length;

  const suggestedSilentCount = suggestedLineChecks.filter((l) => l.status === 'silent').length;
  const suggestedOutOfBoundsCount = suggestedLineChecks.filter(
    (l) => l.status === 'out_of_bounds'
  ).length;
  const suggestedVocalCoverage =
    (timedLines.length - suggestedSilentCount - suggestedOutOfBoundsCount) /
    Math.max(1, timedLines.length);

  const vocalLineCoveragePct = Math.round(
    clamp(
      ((timedLines.length - silentLineCount - outOfBoundsCount) / Math.max(1, timedLines.length)) *
        100,
      0,
      100
    )
  );

  const unmatchedVocalGaps = findUnmatchedVocalGaps(envelope, lineChecks);
  const firstLyricSec = timedLines[0]?.startSec ?? null;
  const introDeltaMs =
    firstLyricSec !== null && envelope.firstVocalSec !== null
      ? Math.round((envelope.firstVocalSec - (firstLyricSec + currentOffsetMs / 1000)) * 1000)
      : null;

  // 4. Normalize sync & structure match scores onto 0–100
  const mapRawScore = (raw: number) => Math.round(clamp(((raw + 0.05) / 0.85) * 100, 0, 100));
  const currentSyncScore = mapRawScore(currentScore);
  const suggestedSyncScore = mapRawScore(bestScore);

  let structureMatchScore =
    suggestedVocalCoverage * 52 +
    clamp(peakLift / 0.22, 0, 1) * 34 +
    (1 - clamp(suggestedOutOfBoundsCount / Math.max(1, timedLines.length), 0, 1)) * 14;

  // Avoid over-penalizing wall-to-wall dense pop songs where gaps barely exist
  if (envelope.vocalCoverageRatio > 0.82 && suggestedVocalCoverage >= 0.78) {
    structureMatchScore = Math.max(structureMatchScore, 74);
  }
  if (metaCheck.status === 'mismatch') {
    structureMatchScore -= 28;
  } else if (metaCheck.status === 'match') {
    structureMatchScore += 8;
  }
  structureMatchScore = Math.round(clamp(structureMatchScore, 0, 100));

  const overallScore = Math.round(
    clamp(
      structureMatchScore * 0.55 +
        currentSyncScore * 0.35 +
        (vocalLineCoveragePct * 0.1),
      0,
      100
    )
  );

  // 5. Verdict classification
  const absOffsetDelta = Math.abs(offsetDeltaMs);
  const absDrift = driftMs !== null ? Math.abs(driftMs) : 0;
  const outOfBoundsRatio = outOfBoundsCount / Math.max(1, timedLines.length);

  let verdict: AudioCheckVerdict = 'good';
  let headline = 'Lyrics match & sync looks solid';
  let summary = `${vocalLineCoveragePct}% of lyric lines overlap detected vocals with tight timing alignment.`;

  const suggestedCoveragePct = Math.round(suggestedVocalCoverage * 100);
  const scoreGain = suggestedSyncScore - currentSyncScore;
  const coverageGain = suggestedCoveragePct - vocalLineCoveragePct;

  if (
    metaCheck.status === 'mismatch' ||
    (structureMatchScore < 42 && suggestedVocalCoverage < 0.58) ||
    outOfBoundsRatio > 0.25
  ) {
    verdict = 'mismatch';
    headline =
      metaCheck.status === 'mismatch'
        ? 'Lyrics may belong to a different song'
        : 'Low audio-to-lyric match';
    summary =
      metaCheck.note ||
      `Only ${suggestedCoveragePct}% of lines fit vocal activity even at the best offset. Check Versions or use Forced Alignment for exact vocal syncing.`;
  } else if (
    absDrift >= 1400 &&
    timedLines.length >= 8 &&
    suggestedVocalCoverage >= 0.55
  ) {
    verdict = 'drift';
    headline = 'Possible timing drift across the track';
    summary = `The second half appears shifted by ~${formatOffsetShort(
      driftMs!
    )} vs the first half. For accurate music alignment, use Forced Alignment (Demucs + WhisperX/stable-ts).`;
  } else if (
    absOffsetDelta >= 550 &&
    (scoreGain >= 16 || (scoreGain >= 10 && coverageGain >= 15))
  ) {
    verdict = 'offset';
    headline = `Likely off by ~${formatOffsetShort(offsetDeltaMs)}`;
    summary = `Shifting the offset from ${formatOffsetShort(
      currentOffsetMs
    )} to ${formatOffsetShort(
      suggestedOffsetMs
    )} produces a much stronger vocal match (${currentSyncScore}% → ${suggestedSyncScore}%).`;
  } else if (silentLineCount >= Math.max(4, Math.round(timedLines.length * 0.45))) {
    verdict = 'mismatch';
    headline = 'Many lines sit over quiet audio';
    summary = `${silentLineCount} of ${timedLines.length} lines fall outside strong vocal energy. Try another version or Forced Alignment.`;
  } else if (unmatchedVocalGaps.length > 0) {
    summary += ` Found ${unmatchedVocalGaps.length} long vocal section${
      unmatchedVocalGaps.length > 1 ? 's' : ''
    } without lyrics.`;
  }

  return {
    trackId: track.id,
    audioDurationSec,
    currentOffsetMs,
    suggestedOffsetMs,
    offsetDeltaMs,
    driftMs,
    overallScore,
    currentSyncScore,
    suggestedSyncScore,
    structureMatchScore,
    vocalLineCoveragePct,
    metadataMatch: metaCheck.status,
    metadataNote: metaCheck.note,
    firstVocalSec: envelope.firstVocalSec,
    firstLyricSec,
    introDeltaMs,
    outOfBoundsCount,
    silentLineCount,
    alignedLineCount,
    shiftedLineCount,
    unmatchedVocalGaps,
    verdict,
    headline,
    summary,
    envelope,
    lineChecks,
    suggestedLineChecks,
    analyzedAt: Date.now(),
  };
}

/**
 * High-level browser runner: decodes the track's offline audio Blob via OfflineAudioContext
 * (never interrupting live playback) and returns a complete verification report.
 */
export async function analyzeTrackLyricsAudio(
  track: TrackRecord,
  lyric: LyricRecord,
  blob: Blob
): Promise<LyricsAudioCheckReport> {
  const decoded = await decodeAudioForWorker(blob);
  const ch0 = new Float32Array(decoded.ch0Buffer);
  const ch1 = decoded.ch1Buffer ? new Float32Array(decoded.ch1Buffer) : null;
  const envelope = extractVocalEnvelopeFromPcm(ch0, ch1, decoded.sampleRate, decoded.duration);
  return verifyLyricsAgainstEnvelope(track, lyric, envelope);
}

export interface LyricAutoFixSummary {
  fixedLyric: LyricRecord;
  appliedGlobalOffsetMs: number;
  appliedDriftMs: number;
  snappedLineCount: number;
  clampedLineCount: number;
  changedLineCount: number;
}

/**
 * Returns true when an audio check report has any automatically fixable timing issues
 * (global offset, drift across halves, early/late lines, or out-of-bounds timestamps).
 */
export function canAutoFixReport(report: LyricsAudioCheckReport): boolean {
  if (report.verdict === 'plain' || report.envelope.isEffectivelySilent) return false;
  if (report.verdict === 'offset' || report.verdict === 'drift') return true;
  if (report.outOfBoundsCount > 0) return true;
  return false;
}

function roundTimeSec(t: number): number {
  return Math.round(t * 1000) / 1000;
}

function remapWords(
  words: LyricWord[] | undefined,
  oldStart: number,
  newStart: number,
  oldEnd: number,
  newEnd: number,
  maxDur: number
): LyricWord[] | undefined {
  if (!words || words.length === 0) return words;
  const oldSpan = Math.max(0.05, oldEnd - oldStart);
  const newSpan = Math.max(0.05, newEnd - newStart);
  const ratio = clamp(newSpan / oldSpan, 0.5, 2.0);
  let cursor = newStart;
  return words.map((w) => {
    const relStart = w.startTime - oldStart;
    const relEnd = Math.max(w.startTime + 0.04, w.endTime) - oldStart;
    const mappedStart = clamp(newStart + relStart * ratio, cursor, Math.max(cursor, maxDur - 0.05));
    const mappedEnd = clamp(
      Math.max(mappedStart + 0.04, newStart + relEnd * ratio),
      mappedStart + 0.04,
      maxDur
    );
    cursor = mappedStart;
    return {
      ...w,
      startTime: roundTimeSec(mappedStart),
      endTime: roundTimeSec(mappedEnd),
    };
  });
}

/** Prefix used in IndexedDB meta store to keep pre-fix lyric snapshots for Reset. */
export const LYRIC_PREFIX_BACKUP_KEY_PREFIX = 'lyric_prefix_backup_v1::';

export function getLyricBackupMetaKey(trackId: string): string {
  return `${LYRIC_PREFIX_BACKUP_KEY_PREFIX}${trackId}`;
}

export interface LineFixChange {
  lineId: string;
  index: number;
  text: string;
  oldStartSec: number;
  newStartSec: number;
  oldEndSec: number;
  newEndSec: number;
  shiftMs: number;
}

export interface LyricAutoFixSummary {
  fixedLyric: LyricRecord;
  appliedGlobalOffsetMs: number;
  appliedDriftMs: number;
  snappedLineCount: number;
  clampedLineCount: number;
  changedLineCount: number;
  lineChanges: LineFixChange[];
}

export interface SingleLineFixResult {
  fixedLyric: LyricRecord;
  change: LineFixChange;
}

/**
 * Finds the best start timestamp for an individual lyric line inside a monotonic
 * local search window by scoring vocal onset lock, pre-start breath/pause contrast,
 * mean vocal energy across the line duration, and continuity with the previous line.
 */
function findBestLineStartSec(
  envelope: VocalEnvelope,
  targetStartSec: number,
  lineDurSec: number,
  minStartSec: number,
  maxStartSec: number,
  radiusSec = 2.2,
  preferredStartSec = targetStartSec
): { startSec: number; score: number } {
  const frameSec = envelope.frameMs / 1000;
  const n = envelope.frameCount;
  const vEnergy = envelope.vocalEnergy;
  const vOnset = envelope.vocalOnset;
  const vActive = envelope.vocalActive;

  const loSec = Math.max(minStartSec, targetStartSec - radiusSec);
  const hiSec = Math.min(maxStartSec, targetStartSec + radiusSec);
  if (hiSec <= loSec) {
    return { startSec: clamp(targetStartSec, 0, Math.max(0, envelope.duration - 0.5)), score: 0 };
  }

  const loF = clamp(Math.floor(loSec / frameSec), 0, n - 1);
  const hiF = clamp(Math.ceil(hiSec / frameSec), loF, n - 1);
  const durFrames = Math.max(4, Math.round(clamp(lineDurSec, 0.4, 8) / frameSec));

  let bestF = clamp(Math.round(targetStartSec / frameSec), loF, hiF);
  let bestScore = -Infinity;

  for (let f = loF; f <= hiF; f++) {
    // 1. Mean vocal energy & activity inside [f, f + durFrames]
    const endF = Math.min(n, f + durFrames);
    let eSum = 0;
    let aSum = 0;
    for (let k = f; k < endF; k++) {
      eSum += vEnergy[k];
      aSum += vActive[k];
    }
    const span = Math.max(1, endF - f);
    const meanEnergy = eSum / span;
    const meanActive = aSum / span;

    // 2. Vocal onset peak right at the start frame (±1 frame)
    let startOnset = vOnset[f];
    if (f > 0) startOnset = Math.max(startOnset, vOnset[f - 1] * 0.85);
    if (f + 1 < n) startOnset = Math.max(startOnset, vOnset[f + 1] * 0.85);

    // 3. Breath/pause contrast right before start (quiet before -> loud at start)
    const preA = Math.max(0, f - 5);
    const preB = Math.max(preA + 1, f - 1);
    let preSum = 0;
    for (let k = preA; k < preB; k++) preSum += vEnergy[k];
    const preEnergy = preSum / Math.max(1, preB - preA);
    const postA = f;
    const postB = Math.min(n, f + 4);
    let postSum = 0;
    for (let k = postA; k < postB; k++) postSum += vEnergy[k];
    const postEnergy = postSum / Math.max(1, postB - postA);
    const edgeContrast = Math.max(0, postEnergy - preEnergy);

    // 4. Smooth continuity prior keeps line near its anchored/neighbor position unless audio clearly disagrees
    const candSec = f * frameSec;
    const distFromTarget = Math.abs(candSec - preferredStartSec);
    const continuityPenalty = (distFromTarget / Math.max(1, radiusSec)) * 0.19;

    const score =
      meanEnergy * 0.44 +
      meanActive * 0.2 +
      startOnset * 0.26 +
      edgeContrast * 0.24 -
      continuityPenalty;

    if (score > bestScore) {
      bestScore = score;
      bestF = f;
    }
  }

  return { startSec: roundTimeSec(bestF * frameSec), score: bestScore };
}

/**
 * Automatically fixes every single timed lyric line individually against the song's
 * vocal energy, onset peaks, pauses, and drift while preserving monotonic order and
 * rescaling all word/background-word timestamps proportionally.
 */
export function autoFixLyricTimestamps(
  lyric: LyricRecord,
  report: LyricsAudioCheckReport
): LyricAutoFixSummary {
  const dur = Math.max(1, report.audioDurationSec);
  const baseShiftSec = report.suggestedOffsetMs / 1000;
  const shouldApplyDrift =
    report.driftMs !== null &&
    Math.abs(report.driftMs) >= 350 &&
    dur >= 30 &&
    report.lineChecks.length >= 6;

  const midSec = dur * 0.5;
  const driftSec = shouldApplyDrift ? clamp(report.driftMs! / 1000, -6, 6) : 0;
  const driftSlope = shouldApplyDrift ? clamp(driftSec / Math.max(15, dur * 0.5), -0.08, 0.08) : 0;
  const appliedDriftMs = shouldApplyDrift ? Math.round(driftSlope * dur * 0.5 * 1000) : 0;

  const warpTime = (t: number): number => {
    const shifted = t + baseShiftSec;
    return shifted + driftSlope * (shifted - midSec);
  };

  let snappedLineCount = 0;
  let clampedLineCount = 0;
  let changedLineCount = 0;
  const lineChanges: LineFixChange[] = [];

  const maxStartGlobal = Math.max(0, dur - 0.5);
  let prevNewStart = -Infinity;
  let runningDeltaSec = 0;
  let hasAnchor = false;

  const nextLines: LyricLine[] = lyric.lines.map((line, index) => {
    if (!line.text.trim() || line.startTime < 0) {
      return line;
    }

    const oldStart = line.startTime;
    const oldEnd =
      line.endTime > line.startTime + 0.15 ? line.endTime : line.startTime + LINE_WINDOW_FALLBACK_SEC;

    const warpedStart = warpTime(oldStart);
    const warpedEnd = warpTime(oldEnd);
    const warpedDur = Math.max(0.25, warpedEnd - warpedStart);

    // Monotonic floor prevents lines from colliding or swapping order
    const minStartSec = prevNewStart > -Infinity ? Math.min(maxStartGlobal, prevNewStart + 0.18) : 0;
    const nextTimed = lyric.lines.slice(index + 1).find((l) => l.text.trim() && l.startTime >= 0);
    const nextAnchorMax = nextTimed
      ? Math.min(maxStartGlobal, warpTime(nextTimed.startTime) + 1.4)
      : maxStartGlobal;
    const maxStartSec = Math.max(minStartSec, Math.min(maxStartGlobal, nextAnchorMax));

    // Align line individually using local vocal phrase & onset peak search
    const preferredStart = hasAnchor ? warpedStart + runningDeltaSec * 0.35 : warpedStart;
    const aligned = findBestLineStartSec(
      report.envelope,
      warpedStart,
      warpedDur,
      minStartSec,
      maxStartSec,
      2.2,
      clamp(preferredStart, minStartSec, maxStartSec)
    );

    let newStart = aligned.startSec;
    const lineDeltaFromWarped = newStart - warpedStart;
    if (Math.abs(lineDeltaFromWarped) >= 0.12) {
      snappedLineCount++;
    }
    // Smooth running residual delta so downstream lines gently track local shifts
    runningDeltaSec = hasAnchor
      ? runningDeltaSec * 0.65 + clamp(lineDeltaFromWarped, -2, 2) * 0.35
      : clamp(lineDeltaFromWarped, -2, 2);
    hasAnchor = true;

    let newEnd = newStart + warpedDur;
    if (newStart < 0 || newStart > maxStartGlobal || newEnd > dur) {
      clampedLineCount++;
    }
    newStart = clamp(newStart, 0, maxStartGlobal);
    newEnd = clamp(Math.max(newStart + 0.25, newEnd), Math.min(dur, newStart + 0.25), dur);
    prevNewStart = newStart;

    const shiftMs = Math.round((newStart - oldStart) * 1000);
    const moved = Math.abs(newStart - oldStart) >= 0.05 || Math.abs(newEnd - oldEnd) >= 0.05;
    if (moved) {
      changedLineCount++;
      lineChanges.push({
        lineId: line.id,
        index,
        text: line.text,
        oldStartSec: oldStart,
        newStartSec: roundTimeSec(newStart),
        oldEndSec: oldEnd,
        newEndSec: roundTimeSec(newEnd),
        shiftMs,
      });
    }

    const nextWords = remapWords(line.words, oldStart, newStart, oldEnd, newEnd, dur);
    let nextBgStart = line.backgroundStartTime;
    let nextBgEnd = line.backgroundEndTime;
    let nextBgWords = line.backgroundWords;
    if (typeof line.backgroundStartTime === 'number' && line.backgroundStartTime >= 0) {
      const bgOldStart = line.backgroundStartTime;
      const bgOldEnd =
        typeof line.backgroundEndTime === 'number' && line.backgroundEndTime > bgOldStart + 0.1
          ? line.backgroundEndTime
          : bgOldStart + 1.5;
      const deltaStart = newStart - oldStart;
      nextBgStart = roundTimeSec(clamp(bgOldStart + deltaStart, 0, maxStartGlobal));
      nextBgEnd = roundTimeSec(
        clamp(Math.max(nextBgStart + 0.2, bgOldEnd + deltaStart), nextBgStart + 0.2, dur)
      );
      nextBgWords = remapWords(
        line.backgroundWords,
        bgOldStart,
        nextBgStart,
        bgOldEnd,
        nextBgEnd,
        dur
      );
    }

    return {
      ...line,
      startTime: roundTimeSec(newStart),
      endTime: roundTimeSec(newEnd),
      ...(nextWords !== undefined ? { words: nextWords } : {}),
      ...(nextBgStart !== undefined ? { backgroundStartTime: nextBgStart } : {}),
      ...(nextBgEnd !== undefined ? { backgroundEndTime: nextBgEnd } : {}),
      ...(nextBgWords !== undefined ? { backgroundWords: nextBgWords } : {}),
    };
  });

  // Final overlap trim pass so previous line ends cleanly before the next line starts
  let lastTimedIdx = -1;
  for (let i = 0; i < nextLines.length; i++) {
    const cur = nextLines[i];
    if (!cur.text.trim() || cur.startTime < 0) continue;
    if (lastTimedIdx >= 0) {
      const prev = nextLines[lastTimedIdx];
      if (prev.endTime > cur.startTime) {
        nextLines[lastTimedIdx] = {
          ...prev,
          endTime: roundTimeSec(Math.max(prev.startTime + 0.15, cur.startTime)),
        };
      }
    }
    lastTimedIdx = i;
  }

  return {
    fixedLyric: {
      ...lyric,
      offsetMs: 0,
      lines: nextLines,
      updatedAt: Date.now(),
    },
    appliedGlobalOffsetMs: report.suggestedOffsetMs,
    appliedDriftMs,
    snappedLineCount,
    clampedLineCount,
    changedLineCount,
    lineChanges,
  };
}

/**
 * Aligns ONE single lyric line individually against the track's vocal energy & onset peaks
 * while keeping all other lines untouched (clamped safely between neighbors).
 */
export function autoFixSingleLine(
  lyric: LyricRecord,
  lineId: string,
  report: LyricsAudioCheckReport
): SingleLineFixResult | null {
  const idx = lyric.lines.findIndex((l) => l.id === lineId);
  if (idx < 0) return null;
  const line = lyric.lines[idx];
  if (!line.text.trim() || line.startTime < 0) return null;

  const dur = Math.max(1, report.audioDurationSec);
  const maxStartGlobal = Math.max(0, dur - 0.5);
  const offsetSec = (lyric.offsetMs || 0) / 1000;

  const prevTimed = [...lyric.lines.slice(0, idx)].reverse().find((l) => l.text.trim() && l.startTime >= 0);
  const nextTimed = lyric.lines.slice(idx + 1).find((l) => l.text.trim() && l.startTime >= 0);

  const curEffStart = line.startTime + offsetSec;
  const oldEnd =
    line.endTime > line.startTime + 0.15 ? line.endTime : line.startTime + LINE_WINDOW_FALLBACK_SEC;
  const lineDur = Math.max(0.25, oldEnd - line.startTime);

  const minEffStart = prevTimed ? Math.min(maxStartGlobal, prevTimed.startTime + offsetSec + 0.18) : 0;
  const maxEffStart = nextTimed
    ? Math.max(minEffStart, Math.min(maxStartGlobal, nextTimed.startTime + offsetSec - 0.18))
    : maxStartGlobal;

  const aligned = findBestLineStartSec(
    report.envelope,
    curEffStart,
    lineDur,
    minEffStart,
    maxEffStart,
    2.6,
    curEffStart
  );

  const newEffStart = clamp(aligned.startSec, minEffStart, maxEffStart);
  const newRawStart = roundTimeSec(newEffStart - offsetSec);
  const newRawEnd = roundTimeSec(
    Math.min(
      nextTimed ? nextTimed.startTime : dur - offsetSec,
      Math.max(newRawStart + 0.25, newRawStart + lineDur)
    )
  );

  const shiftMs = Math.round((newRawStart - line.startTime) * 1000);
  if (Math.abs(shiftMs) < 50) return null;

  const nextLines = lyric.lines.slice();
  const nextWords = remapWords(line.words, line.startTime, newRawStart, oldEnd, newRawEnd, dur - offsetSec);
  nextLines[idx] = {
    ...line,
    startTime: newRawStart,
    endTime: newRawEnd,
    ...(nextWords !== undefined ? { words: nextWords } : {}),
  };

  return {
    fixedLyric: {
      ...lyric,
      lines: nextLines,
      updatedAt: Date.now(),
    },
    change: {
      lineId: line.id,
      index: idx,
      text: line.text,
      oldStartSec: line.startTime,
      newStartSec: newRawStart,
      oldEndSec: oldEnd,
      newEndSec: newRawEnd,
      shiftMs,
    },
  };
}


