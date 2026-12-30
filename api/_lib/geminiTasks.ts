import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-helium';

const MAX_RENAME_BATCH = 25;
const MAX_CANDIDATES = 40;

export interface GeminiRenameInput {
  title: string;
  artist?: string;
  fileName?: string;
}

export interface GeminiRenameResultItem {
  index: number;
  title: string;
  artist: string;
}

export interface GeminiLyricCandidateInput {
  sourceId?: string;
  title: string;
  artist?: string;
  duration?: number;
  syncMode: 'word' | 'line' | 'plain';
  lineCount?: number;
  preview?: string;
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

export function getGeminiStatus(): { configured: boolean; model: string } {
  return {
    configured: Boolean(getGeminiApiKey()),
    model: GEMINI_MODEL,
  };
}

function parseJsonSafe(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    if (!fenced) return null;
    try {
      return JSON.parse(fenced) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

function readTokenUsage(interaction: unknown): number | undefined {
  const usage = (interaction as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== 'object') return undefined;
  if (typeof usage.total_tokens === 'number') return usage.total_tokens;
  const inp =
    typeof usage.total_input_tokens === 'number'
      ? usage.total_input_tokens
      : typeof usage.input_tokens === 'number'
        ? usage.input_tokens
        : undefined;
  const out =
    typeof usage.total_output_tokens === 'number'
      ? usage.total_output_tokens
      : typeof usage.output_tokens === 'number'
        ? usage.output_tokens
        : undefined;
  return inp !== undefined && out !== undefined ? inp + out : undefined;
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 403,
      message: 'Gemini rejected the API key. Check GEMINI_API_KEY configuration.',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return {
      status: 429,
      message: 'Gemini rate limit reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 502,
    message: raw ? `Gemini request failed: ${raw.slice(0, 180)}` : 'Gemini request failed.',
  };
}

/**
 * Normalizes Gemini rename tuple output `[[index, title, artist]]` safely.
 */
export function normalizeRenameResults(
  rawItems: unknown,
  inputs: GeminiRenameInput[]
): GeminiRenameResultItem[] {
  if (!Array.isArray(rawItems)) return [];
  const byIdx = new Map<number, GeminiRenameResultItem>();

  for (const row of rawItems) {
    let idx: number;
    let title: string;
    let artist: string;

    if (Array.isArray(row)) {
      idx = Number(row[0]);
      title = typeof row[1] === 'string' ? row[1].trim() : '';
      artist = typeof row[2] === 'string' ? row[2].trim() : '';
    } else if (row && typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      idx = Number(obj.i ?? obj.index);
      title = typeof obj.t === 'string' ? obj.t.trim() : typeof obj.title === 'string' ? obj.title.trim() : '';
      artist = typeof obj.a === 'string' ? obj.a.trim() : typeof obj.artist === 'string' ? obj.artist.trim() : '';
    } else {
      continue;
    }

    if (!Number.isInteger(idx) || idx < 0 || idx >= inputs.length || !title) continue;
    byIdx.set(idx, {
      index: idx,
      title: title.slice(0, 180),
      artist: (artist || inputs[idx].artist || 'Unknown Artist').slice(0, 140),
    });
  }

  return Array.from(byIdx.values()).sort((a, b) => a.index - b.index);
}

/**
 * Ultra low-token Gemini batch song renamer (up to 25 songs per call).
 * Removes junk like (TV size ver.), [Official Music Video], bitrates, track numbers,
 * while preserving real song versions like Slowed, Reverb, Remix, Sped Up, 8D Audio, Live, Acoustic, feat.
 */
export async function runGeminiRenameBatch(body: Record<string, unknown>): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      body: { configured: false, error: 'GEMINI_API_KEY is not configured.' },
    };
  }

  const rawTracks = Array.isArray(body.tracks) ? body.tracks : [];
  const tracks: GeminiRenameInput[] = [];
  for (let i = 0; i < rawTracks.length && tracks.length < MAX_RENAME_BATCH; i++) {
    const t = rawTracks[i] as Record<string, unknown> | null;
    if (!t || typeof t !== 'object') continue;
    const title = typeof t.title === 'string' ? t.title.trim() : '';
    const fileName = typeof t.fileName === 'string' ? t.fileName.trim() : '';
    if (!title && !fileName) continue;
    tracks.push({
      title: (title || fileName).slice(0, 200),
      artist: typeof t.artist === 'string' ? t.artist.trim().slice(0, 140) : '',
      fileName: fileName.slice(0, 200),
    });
  }

  if (tracks.length === 0) {
    return { status: 400, body: { error: 'No tracks provided for rename.' } };
  }

  const lines = tracks
    .map((t, i) => `${i}|${t.title}|${t.artist || ''}|${t.fileName || ''}`)
    .join('\n');

  const prompt =
    'Clean each song to its proper original formatted Title and Artist.\n' +
    'REMOVE: (TV size ver.), (TV Size), [Official Music Video], [Official Audio], [Lyrics], (HD), (HQ), bitrates like 320kbps, file extensions, track numbers.\n' +
    'KEEP: Slowed, Reverb, Remix, Sped Up, Nightcore, 8D Audio, Live, Acoustic, Instrumental, Extended, feat./ft. artists.\n' +
    'If artist is Unknown/empty and appears in title/filename, extract it. Keep non-Latin titles in their original script.\n' +
    'Format: index|title|artist|filename\n' +
    lines;

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: 'Return JSON {r:[[index,title,artist]]}. Be accurate and concise.',
      input: prompt,
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            r: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  i: { type: 'integer' },
                  t: { type: 'string' },
                  a: { type: 'string' },
                },
                required: ['i', 't', 'a'],
              },
            },
          },
          required: ['r'],
        },
      },
      store: false,
    });

    const parsed = parseJsonSafe(interaction.output_text || '');
    if (!parsed) {
      return { status: 502, body: { error: 'Gemini returned unreadable rename output.' } };
    }

    const results = normalizeRenameResults(parsed.r, tracks);
    const totalTokens = readTokenUsage(interaction);

    return {
      status: 200,
      body: {
        configured: true,
        model: GEMINI_MODEL,
        results,
        ...(totalTokens !== undefined ? { totalTokens } : {}),
      },
    };
  } catch (err) {
    const mapped = mapGeminiError(err);
    return { status: mapped.status, body: { error: mapped.message } };
  }
}

/**
 * Deterministic fallback scorer used when only 1 candidate exists or Gemini is unavailable.
 * Strongly prefers word-synced lyrics, then line-synced, then plain, with closest duration match.
 */
export function selectBestLyricFallback(
  trackDuration: number,
  candidates: GeminiLyricCandidateInput[]
): number {
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let score = c.syncMode === 'word' ? 1000 : c.syncMode === 'line' ? 500 : 100;
    if (trackDuration > 0 && c.duration && c.duration > 0) {
      const diff = Math.abs(c.duration - trackDuration);
      score -= Math.min(400, diff * 12);
    }
    if (c.lineCount && c.lineCount > 0) {
      score += Math.min(40, c.lineCount * 0.5);
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Ultra low-token Gemini best-lyric chooser.
 * Compares metadata of ALL available lyric candidates (~15 tokens/candidate, ~12 output tokens)
 * and picks the single best match — strongly preferring WORD-synced lyrics whenever valid.
 */
export async function runGeminiPickLyrics(body: Record<string, unknown>): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const rawTrack = (body.track && typeof body.track === 'object'
    ? body.track
    : {}) as Record<string, unknown>;
  const trackTitle = typeof rawTrack.title === 'string' ? rawTrack.title.trim().slice(0, 160) : '';
  const trackArtist = typeof rawTrack.artist === 'string' ? rawTrack.artist.trim().slice(0, 140) : '';
  const trackDuration =
    typeof rawTrack.duration === 'number' && Number.isFinite(rawTrack.duration)
      ? Math.round(rawTrack.duration)
      : 0;
  const trackFile = typeof rawTrack.fileName === 'string' ? rawTrack.fileName.trim().slice(0, 160) : '';

  const rawCandidates = Array.isArray(body.candidates) ? body.candidates : [];
  const candidates: GeminiLyricCandidateInput[] = [];
  for (let i = 0; i < rawCandidates.length && candidates.length < MAX_CANDIDATES; i++) {
    const c = rawCandidates[i] as Record<string, unknown> | null;
    if (!c || typeof c !== 'object') continue;
    const syncMode =
      c.syncMode === 'word' || c.syncMode === 'line' || c.syncMode === 'plain'
        ? c.syncMode
        : 'plain';
    candidates.push({
      sourceId: typeof c.sourceId === 'string' ? c.sourceId.slice(0, 20) : '',
      title: typeof c.title === 'string' ? c.title.trim().slice(0, 120) : '',
      artist: typeof c.artist === 'string' ? c.artist.trim().slice(0, 100) : '',
      duration:
        typeof c.duration === 'number' && Number.isFinite(c.duration)
          ? Math.round(c.duration)
          : undefined,
      syncMode,
      lineCount:
        typeof c.lineCount === 'number' && Number.isFinite(c.lineCount)
          ? Math.round(c.lineCount)
          : undefined,
      preview: typeof c.preview === 'string' ? c.preview.replace(/\s+/g, ' ').trim().slice(0, 60) : '',
    });
  }

  if (candidates.length === 0) {
    return { status: 400, body: { error: 'No lyric candidates provided.' } };
  }

  // Zero-token shortcut when only one candidate is available.
  if (candidates.length === 1) {
    return {
      status: 200,
      body: {
        configured: Boolean(getGeminiApiKey()),
        usedGemini: false,
        bestIndex: 0,
        reason: 'Only available version',
      },
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      status: 503,
      body: {
        configured: false,
        error: 'GEMINI_API_KEY is not configured.',
        bestIndex: selectBestLyricFallback(trackDuration, candidates),
      },
    };
  }

  const rows = candidates
    .map(
      (c, i) =>
        `${i}|${c.sourceId || '?'}|${c.syncMode}|${c.duration ?? 0}s|${c.lineCount ?? 0}L|${c.title}|${c.artist || ''}|${c.preview || ''}`
    )
    .join('\n');

  const prompt =
    `Pick best lyric index for song:\n` +
    `T:${trackTitle}|${trackArtist}|${trackDuration}s|${trackFile}\n` +
    `Priority: 1) Correct song & version (match duration/remix/slowed/live/TV size) 2) STRONGLY prefer word-synced (word) > line > plain 3) Complete lyric lines.\n` +
    `Candidates (idx|src|sync|dur|lines|title|artist|preview):\n` +
    rows;

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: 'Return JSON {i,r} where i is best candidate index and r is a 3-6 word reason.',
      input: prompt,
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            i: { type: 'integer' },
            r: { type: 'string' },
          },
          required: ['i', 'r'],
        },
      },
      store: false,
    });

    const parsed = parseJsonSafe(interaction.output_text || '');
    const rawIdx = parsed ? Number(parsed.i) : NaN;
    const bestIndex =
      Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < candidates.length
        ? rawIdx
        : selectBestLyricFallback(trackDuration, candidates);
    const reason =
      parsed && typeof parsed.r === 'string' && parsed.r.trim()
        ? parsed.r.trim().slice(0, 80)
        : candidates[bestIndex].syncMode === 'word'
          ? 'Best matching word-synced version'
          : 'Best matching version';
    const totalTokens = readTokenUsage(interaction);

    return {
      status: 200,
      body: {
        configured: true,
        usedGemini: true,
        model: GEMINI_MODEL,
        bestIndex,
        reason,
        ...(totalTokens !== undefined ? { totalTokens } : {}),
      },
    };
  } catch (err) {
    const mapped = mapGeminiError(err);
    return { status: mapped.status, body: { error: mapped.message } };
  }
}
