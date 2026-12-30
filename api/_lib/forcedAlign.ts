export interface AlignInputLine {
  id: string;
  text: string;
}

export interface AlignedWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface AlignedLine {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  words: AlignedWord[];
}

export interface AlignmentServiceStatus {
  configured: boolean;
  engine: string;
  supportsWordTimestamps: boolean;
  supportsVocalSeparation: boolean;
}

const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // 24 MB decoded audio limit
const MAX_LINES = 600;
const REQUEST_TIMEOUT_MS = 180_000;

function getServiceUrl(): string {
  return (process.env.ALIGNMENT_SERVICE_URL || '').trim().replace(/\/+$/, '');
}

function getServiceToken(): string {
  return (process.env.ALIGNMENT_SERVICE_TOKEN || '').trim();
}

export function getForcedAlignmentStatus(): AlignmentServiceStatus {
  const configured = Boolean(getServiceUrl());
  return {
    configured,
    engine: process.env.ALIGNMENT_ENGINE_LABEL?.trim() || 'Demucs + stable-ts / WhisperX',
    supportsWordTimestamps: true,
    supportsVocalSeparation: true,
  };
}

function validateAndSanitizeLines(rawLines: unknown): AlignInputLine[] {
  if (!Array.isArray(rawLines)) return [];
  const out: AlignInputLine[] = [];
  for (let i = 0; i < rawLines.length && out.length < MAX_LINES; i++) {
    const item = rawLines[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ln_${i}`;
    out.push({ id, text: text.slice(0, 400) });
  }
  return out;
}

function sanitizeBase64Audio(raw: unknown): Buffer | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleaned) return null;
  // Rough pre-check before allocating buffer
  const estBytes = Math.floor((cleaned.length * 3) / 4);
  if (estBytes <= 0 || estBytes > MAX_AUDIO_BYTES) return null;
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0 || buf.length > MAX_AUDIO_BYTES) return null;
  return buf;
}

export async function runForcedAlignmentProxy(body: Record<string, unknown>): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const serviceUrl = getServiceUrl();
  if (!serviceUrl) {
    return {
      status: 503,
      body: {
        configured: false,
        error:
          'Forced alignment worker (Demucs + stable-ts/WhisperX) is not configured yet. Deploy the included alignment-service/ Python worker and set ALIGNMENT_SERVICE_URL.',
      },
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(serviceUrl);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }
  } catch {
    return {
      status: 500,
      body: {
        configured: false,
        error: 'ALIGNMENT_SERVICE_URL must be a valid http(s) URL.',
      },
    };
  }

  const lines = validateAndSanitizeLines(body.lines);
  if (lines.length === 0) {
    return { status: 400, body: { error: 'No lyric lines were provided for alignment.' } };
  }

  const audioBuffer = sanitizeBase64Audio(body.audioBase64);
  if (!audioBuffer) {
    return {
      status: 400,
      body: { error: 'Missing or oversized audio file (max 24 MB for forced alignment).' },
    };
  }

  const fileName =
    typeof body.fileName === 'string' && body.fileName.trim()
      ? body.fileName.trim().slice(0, 120)
      : 'track.mp3';
  const mimeType =
    typeof body.mimeType === 'string' && body.mimeType.startsWith('audio/')
      ? body.mimeType
      : 'audio/mpeg';
  const language =
    typeof body.language === 'string' && /^[a-z]{2,3}$/i.test(body.language.trim())
      ? body.language.trim().toLowerCase()
      : undefined;

  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(audioBuffer)], { type: mimeType }), fileName);
  form.append('lines_json', JSON.stringify(lines));
  if (language) form.append('language', language);

  const headers: Record<string, string> = {};
  const token = getServiceToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const endpoint = `${parsedUrl.toString().replace(/\/+$/, '')}/align`;
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    });

    const data = (await upstream.json().catch(() => null)) as Record<string, unknown> | null;
    if (!upstream.ok || !data || !Array.isArray(data.lines)) {
      return {
        status: upstream.status >= 400 ? upstream.status : 502,
        body: {
          error:
            (typeof data?.error === 'string' && data.error) ||
            (typeof data?.detail === 'string' && data.detail) ||
            `Forced alignment worker returned HTTP ${upstream.status}.`,
        },
      };
    }

    const alignedLines: AlignedLine[] = [];
    for (let i = 0; i < data.lines.length; i++) {
      const rawLine = data.lines[i] as Record<string, unknown> | null;
      if (!rawLine || typeof rawLine !== 'object') continue;
      const startTime = Number(rawLine.startTime);
      const endTime = Number(rawLine.endTime);
      const text = typeof rawLine.text === 'string' ? rawLine.text : lines[i]?.text || '';
      const id = typeof rawLine.id === 'string' ? rawLine.id : lines[i]?.id || `ln_${i}`;
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0) continue;

      const rawWords = Array.isArray(rawLine.words) ? rawLine.words : [];
      const words: AlignedWord[] = [];
      for (const rw of rawWords) {
        const w = rw as Record<string, unknown> | null;
        if (!w || typeof w !== 'object') continue;
        const ws = Number(w.startTime);
        const we = Number(w.endTime);
        const wt = typeof w.text === 'string' ? w.text.trim() : '';
        if (!wt || !Number.isFinite(ws) || !Number.isFinite(we) || ws < 0) continue;
        words.push({
          text: wt,
          startTime: Math.round(ws * 1000) / 1000,
          endTime: Math.round(Math.max(ws + 0.04, we) * 1000) / 1000,
        });
      }

      alignedLines.push({
        id,
        text,
        startTime: Math.round(startTime * 1000) / 1000,
        endTime: Math.round(Math.max(startTime + 0.15, endTime) * 1000) / 1000,
        words,
      });
    }

    if (alignedLines.length === 0) {
      return {
        status: 502,
        body: { error: 'Alignment worker did not return any valid timestamps.' },
      };
    }

    return {
      status: 200,
      body: {
        configured: true,
        engine: typeof data.engine === 'string' ? data.engine : 'Demucs + stable-ts',
        vocalSeparated: Boolean(data.vocalSeparated),
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : undefined,
        lines: alignedLines,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        status: 504,
        body: { error: 'Forced alignment timed out after 3 minutes.' },
      };
    }
    return {
      status: 502,
      body: {
        error:
          err instanceof Error
            ? `Could not reach alignment worker: ${err.message}`
            : 'Could not reach forced alignment worker.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
