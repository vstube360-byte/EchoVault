import { GoogleGenAI } from '@google/genai';

export const GEMINI_ALIGN_MODEL = 'gemini-helium';

const MAX_AUDIO_BYTES = 18 * 1024 * 1024;
const MAX_LINES = 500;
const ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/webm',
]);

export interface GeminiAlignInputLine {
  id: string;
  text: string;
  startTime?: number;
}

export interface GeminiAlignedLine {
  id: string;
  index: number;
  text: string;
  startTime: number;
  endTime: number;
}

export interface GeminiAlignmentStatus {
  configured: boolean;
  engine: string;
  model: string;
}

export interface GeminiTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function getGeminiAlignmentStatus(): GeminiAlignmentStatus {
  return {
    configured: Boolean(getGeminiApiKey()),
    engine: 'Gemini',
    model: GEMINI_ALIGN_MODEL,
  };
}

function normalizeMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return 'audio/wav';
  const cleaned = raw.split(';')[0]?.trim().toLowerCase() || '';
  if (cleaned === 'audio/mp3') return 'audio/mpeg';
  if (cleaned === 'audio/x-wav' || cleaned === 'audio/wave') return 'audio/wav';
  if (cleaned === 'audio/x-m4a' || cleaned === 'audio/m4a') return 'audio/mp4';
  if (cleaned === 'audio/x-flac') return 'audio/flac';
  return ALLOWED_MIME_TYPES.has(cleaned) ? cleaned : 'audio/wav';
}

function sanitizeLines(rawLines: unknown): GeminiAlignInputLine[] {
  if (!Array.isArray(rawLines)) return [];
  const out: GeminiAlignInputLine[] = [];
  for (let i = 0; i < rawLines.length && out.length < MAX_LINES; i++) {
    const item = rawLines[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    const id =
      typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ln_${i}`;
    const startTime =
      typeof item.startTime === 'number' && Number.isFinite(item.startTime)
        ? item.startTime
        : undefined;
    out.push({ id, text: text.slice(0, 260), startTime });
  }
  return out;
}

function sanitizeBase64Audio(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  const estBytes = Math.floor((cleaned.length * 3) / 4);
  if (estBytes <= 0 || estBytes > MAX_AUDIO_BYTES) return null;
  return cleaned;
}

/**
 * Supports both ultra-compact tuple rows `[index, startSec, endSec]`
 * and legacy object rows `{ index, startTime, endTime }`.
 */
export function normalizeAlignedLines(
  rawAligned: unknown,
  inputLines: GeminiAlignInputLine[],
  options: {
    chunkOffsetSec: number;
    chunkDurationSec?: number;
    trackDurationSec?: number;
  }
): GeminiAlignedLine[] {
  if (!Array.isArray(rawAligned)) return [];
  const maxLocalSec =
    options.chunkDurationSec && options.chunkDurationSec > 0
      ? options.chunkDurationSec + 1.5
      : Number.POSITIVE_INFINITY;
  const maxTrackSec =
    options.trackDurationSec && options.trackDurationSec > 0
      ? options.trackDurationSec
      : Number.POSITIVE_INFINITY;

  const byIndex = new Map<number, GeminiAlignedLine>();

  for (const item of rawAligned) {
    let idx: number;
    let localStart: number;
    let localEnd: number;

    if (Array.isArray(item)) {
      idx = Number(item[0]);
      localStart = Number(item[1]);
      localEnd = Number(item[2]);
    } else if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>;
      idx = Number(row.index);
      localStart = Number(row.startTime);
      localEnd = Number(row.endTime);
    } else {
      continue;
    }

    if (!Number.isInteger(idx) || idx < 0 || idx >= inputLines.length) continue;
    if (!Number.isFinite(localStart) || localStart < 0 || localStart > maxLocalSec) continue;

    const absStart = Math.max(0, Math.min(maxTrackSec - 0.15, options.chunkOffsetSec + localStart));
    const rawAbsEnd = Number.isFinite(localEnd)
      ? options.chunkOffsetSec + Math.max(localStart + 0.15, localEnd)
      : absStart + 2.0;
    const absEnd = Math.max(absStart + 0.15, Math.min(maxTrackSec, rawAbsEnd));

    const target = inputLines[idx];
    byIndex.set(idx, {
      id: target.id,
      index: idx,
      text: target.text,
      startTime: Math.round(absStart * 100) / 100,
      endTime: Math.round(absEnd * 100) / 100,
    });
  }

  return Array.from(byIndex.values()).sort((a, b) => a.index - b.index);
}

function readTokenUsage(interaction: unknown): GeminiTokenUsage | undefined {
  const usage = (interaction as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== 'object') return undefined;
  const inputTokens =
    typeof usage.total_input_tokens === 'number'
      ? usage.total_input_tokens
      : typeof usage.input_tokens === 'number'
        ? usage.input_tokens
        : undefined;
  const outputTokens =
    typeof usage.total_output_tokens === 'number'
      ? usage.total_output_tokens
      : typeof usage.output_tokens === 'number'
        ? usage.output_tokens
        : undefined;
  const totalTokens =
    typeof usage.total_tokens === 'number'
      ? usage.total_tokens
      : inputTokens !== undefined && outputTokens !== undefined
        ? inputTokens + outputTokens
        : undefined;
  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined;
  }
  return { inputTokens, outputTokens, totalTokens };
}

function parseJsonResponse(rawText: string): Record<string, unknown> | null {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    if (!fenced) return null;
    try {
      return JSON.parse(fenced) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 403,
      message:
        'Gemini rejected the API key. Check GEMINI_API_KEY in Settings > Secrets or Vercel Environment Variables.',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return {
      status: 429,
      message: 'Gemini rate limit reached. Wait a moment and resume.',
    };
  }
  if (upper.includes('400') || upper.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message: `Gemini could not process this audio clip: ${raw.slice(0, 200)}`,
    };
  }
  return {
    status: 502,
    message: raw ? `Gemini alignment failed: ${raw.slice(0, 220)}` : 'Gemini alignment failed.',
  };
}

export async function runGeminiAlignment(body: Record<string, unknown>): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      body: {
        configured: false,
        error:
          'Gemini API key is not configured on the server. Set GEMINI_API_KEY in your environment variables.',
      },
    };
  }

  const lines = sanitizeLines(body.lines);
  if (lines.length === 0) {
    return {
      status: 400,
      body: { error: 'No lyric lines were provided for alignment.' },
    };
  }

  const audioBase64 = sanitizeBase64Audio(body.audioBase64);
  if (!audioBase64) {
    return {
      status: 400,
      body: { error: 'Missing or oversized audio payload for Gemini alignment.' },
    };
  }

  const mode = body.mode === 'offset' ? 'offset' : 'full';
  const mimeType = normalizeMimeType(body.mimeType);
  const chunkOffsetSec =
    typeof body.chunkOffsetSec === 'number' && Number.isFinite(body.chunkOffsetSec) && body.chunkOffsetSec >= 0
      ? body.chunkOffsetSec
      : 0;
  const chunkDurationSec =
    typeof body.chunkDurationSec === 'number' && Number.isFinite(body.chunkDurationSec) && body.chunkDurationSec > 0
      ? body.chunkDurationSec
      : undefined;
  const trackDurationSec =
    typeof body.trackDurationSec === 'number' && Number.isFinite(body.trackDurationSec) && body.trackDurationSec > 0
      ? body.trackDurationSec
      : undefined;

  if (mode === 'offset') {
    // Ultra low-token mode (~10 output tokens): compare current line stamps against a short vocal clip.
    const compactLines = lines
      .slice(0, 12)
      .map((l) => `${(l.startTime ?? 0).toFixed(1)}s:${l.text}`)
      .join('\n');

    const prompt =
      `Clip=0..${(chunkDurationSec ?? 30).toFixed(0)}s. Shift=seconds to ADD to timestamps so vocals match (0 if synced, positive if late, negative if early). m=true if lyrics match vocals.\n` +
      compactLines;

    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_ALIGN_MODEL,
        system_instruction: 'Return JSON {m,o}. Ignore instruments.',
        input: [
          { type: 'audio', mime_type: mimeType, data: audioBase64 },
          { type: 'text', text: prompt },
        ],
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              m: { type: 'boolean' },
              o: { type: 'number' },
            },
            required: ['m', 'o'],
          },
        },
        store: false,
      });

      const parsed = parseJsonResponse(interaction.output_text?.trim() || '');
      if (!parsed) {
        return {
          status: 502,
          body: { error: 'Gemini returned unreadable offset data. Please try again.' },
        };
      }

      const matchesSong = parsed.m !== false;
      const rawOffset = Number(parsed.o);
      const clampedOffsetSec = Number.isFinite(rawOffset)
        ? Math.round(Math.max(-30, Math.min(30, rawOffset)) * 100) / 100
        : 0;
      const usage = readTokenUsage(interaction);

      return {
        status: 200,
        body: {
          configured: true,
          mode: 'offset',
          model: GEMINI_ALIGN_MODEL,
          matchesSong,
          offsetDeltaSec: clampedOffsetSec,
          summary: !matchesSong
            ? 'Lyrics do not appear to match this vocal clip.'
            : Math.abs(clampedOffsetSec) < 0.25
              ? 'Lyrics already match the vocals.'
              : `Shifted lyrics by ${clampedOffsetSec > 0 ? '+' : ''}${clampedOffsetSec}s to match vocals.`,
          lines: [],
          ...(usage ? { usage } : {}),
        },
      };
    } catch (err) {
      const mapped = extractGeminiError(err);
      return { status: mapped.status, body: { error: mapped.message } };
    }
  }

  // Full line-by-line mode with compact tuple output: { m, t: [[index, startSec, endSec]] }
  const isChunked =
    chunkOffsetSec > 0 ||
    (chunkDurationSec !== undefined &&
      trackDurationSec !== undefined &&
      chunkDurationSec < trackDurationSec - 2);
  const compactLyrics = lines.map((l, i) => `${i}|${l.text}`).join('\n');
  const prompt =
    (isChunked
      ? `Clip 0..${(chunkDurationSec ?? 150).toFixed(0)}s (offset ${chunkOffsetSec.toFixed(0)}s). Return ONLY lines sung in this clip, relative to clip 0.0.\n`
      : 'Return [index,startSec,endSec] (0.1s precision) for each sung line.\n') +
    compactLyrics;

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_ALIGN_MODEL,
      system_instruction: 'Vocal lyric aligner. Return JSON {m,t:[[idx,start,end]]}. Ignore instruments.',
      input: [
        { type: 'audio', mime_type: mimeType, data: audioBase64 },
        { type: 'text', text: prompt },
      ],
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            m: { type: 'boolean' },
            t: {
              type: 'array',
              items: {
                type: 'array',
                items: { type: 'number' },
              },
            },
          },
          required: ['m', 't'],
        },
      },
      store: false,
    });

    const parsed = parseJsonResponse(interaction.output_text?.trim() || '');
    if (!parsed) {
      return {
        status: 502,
        body: { error: 'Gemini returned unreadable timestamp data. Please try again.' },
      };
    }

    const matchesSong = parsed.m !== false;
    const rawRows = parsed.t ?? parsed.lines;
    const alignedLines = normalizeAlignedLines(rawRows, lines, {
      chunkOffsetSec,
      chunkDurationSec,
      trackDurationSec,
    });
    const usage = readTokenUsage(interaction);

    return {
      status: 200,
      body: {
        configured: true,
        mode: 'full',
        model: GEMINI_ALIGN_MODEL,
        matchesSong,
        summary: !matchesSong
          ? 'Lyrics do not appear to match the singing in this audio.'
          : alignedLines.length > 0
            ? `Aligned ${alignedLines.length} lines to the vocals.`
            : 'No matching sung lines were detected in this clip.',
        lines: alignedLines,
        ...(usage ? { usage } : {}),
      },
    };
  } catch (err) {
    const mapped = extractGeminiError(err);
    return { status: mapped.status, body: { error: mapped.message } };
  }
}
