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
  album?: string;
  duration?: number;
  syncMode: 'word' | 'line' | 'plain';
  lineCount?: number;
  preview?: string;
}

export interface GeminiTrackMetaInput {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  genre?: string;
  duration?: number;
  fileName?: string;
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

function normalizeMetaTokenString(value?: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(expected: string, candidate: string): number {
  const normExp = normalizeMetaTokenString(expected);
  const normCand = normalizeMetaTokenString(candidate);
  if (!normExp || !normCand) return 0;
  if (normExp === normCand) return 1;
  if (normCand.includes(normExp) || normExp.includes(normCand)) return 0.78;
  const expTokens = new Set(normExp.split(' ').filter((t) => t.length >= 2));
  const candTokens = new Set(normCand.split(' ').filter((t) => t.length >= 2));
  if (expTokens.size === 0 || candTokens.size === 0) return 0;
  let shared = 0;
  for (const t of expTokens) {
    if (candTokens.has(t)) shared++;
  }
  return shared / Math.max(expTokens.size, candTokens.size);
}

/**
 * Deterministic fallback scorer used when only 1 candidate exists or Gemini is unavailable.
 * Matches song title/artist/album/duration and strongly prefers word > line > plain sync.
 */
export function selectBestLyricFallback(
  trackMetaOrDuration: number | GeminiTrackMetaInput,
  candidates: GeminiLyricCandidateInput[],
  options?: { blockWordLyrics?: boolean }
): number {
  const blockWordLyrics = Boolean(options?.blockWordLyrics);
  const meta: GeminiTrackMetaInput =
    typeof trackMetaOrDuration === 'number'
      ? { duration: trackMetaOrDuration }
      : trackMetaOrDuration || {};
  const trackDuration = meta.duration && meta.duration > 0 ? meta.duration : 0;
  const hasRealArtist = Boolean(meta.artist && !/^unknown(\s+artist)?$/i.test(meta.artist.trim()));
  const hasRealAlbum = Boolean(meta.album && !/^unknown(\s+album)?$/i.test(meta.album.trim()));

  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let score = blockWordLyrics
      ? c.syncMode === 'line'
        ? 1000
        : c.syncMode === 'plain'
          ? 500
          : 200
      : c.syncMode === 'word'
        ? 1000
        : c.syncMode === 'line'
          ? 500
          : 100;

    if (meta.title) {
      const titleSim = tokenOverlapScore(meta.title, c.title);
      score += titleSim * 220;
      if (titleSim === 0) score -= 180;
    }
    if (hasRealArtist && c.artist) {
      const artistSim = tokenOverlapScore(meta.artist!, c.artist);
      score += artistSim * 180;
      if (artistSim === 0) score -= 120;
    }
    if (hasRealAlbum && c.album) {
      score += tokenOverlapScore(meta.album!, c.album) * 80;
    }

    if (trackDuration > 0 && c.duration && c.duration > 0) {
      const diff = Math.abs(c.duration - trackDuration);
      score -= Math.min(480, diff * 14);
      if (diff <= 2) score += 60;
    }
    if (c.lineCount && c.lineCount > 0) {
      score += Math.min(45, c.lineCount * 0.5);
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
 * Compares rich song metadata (title, artist, album, year, genre, duration, filename)
 * against all available lyric candidates and automatically picks the single best match —
 * strongly preferring WORD-synced lyrics whenever valid.
 */
export async function runGeminiPickLyrics(body: Record<string, unknown>): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const rawTrack = (body.track && typeof body.track === 'object'
    ? body.track
    : {}) as Record<string, unknown>;
  const blockWordLyrics = Boolean(body.blockWordLyrics);
  const trackTitle = typeof rawTrack.title === 'string' ? rawTrack.title.trim().slice(0, 160) : '';
  const trackArtist = typeof rawTrack.artist === 'string' ? rawTrack.artist.trim().slice(0, 140) : '';
  const trackAlbum = typeof rawTrack.album === 'string' ? rawTrack.album.trim().slice(0, 140) : '';
  const trackGenre = typeof rawTrack.genre === 'string' ? rawTrack.genre.trim().slice(0, 80) : '';
  const trackYear =
    typeof rawTrack.year === 'number' && Number.isFinite(rawTrack.year) && rawTrack.year > 1800
      ? Math.round(rawTrack.year)
      : undefined;
  const trackDuration =
    typeof rawTrack.duration === 'number' && Number.isFinite(rawTrack.duration)
      ? Math.round(rawTrack.duration)
      : 0;
  const trackFile = typeof rawTrack.fileName === 'string' ? rawTrack.fileName.trim().slice(0, 160) : '';

  const trackMeta: GeminiTrackMetaInput = {
    title: trackTitle,
    artist: trackArtist,
    album: trackAlbum,
    year: trackYear,
    genre: trackGenre,
    duration: trackDuration,
    fileName: trackFile,
  };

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
      album: typeof c.album === 'string' ? c.album.trim().slice(0, 100) : '',
      duration:
        typeof c.duration === 'number' && Number.isFinite(c.duration)
          ? Math.round(c.duration)
          : undefined,
      syncMode,
      lineCount:
        typeof c.lineCount === 'number' && Number.isFinite(c.lineCount)
          ? Math.round(c.lineCount)
          : undefined,
      preview: typeof c.preview === 'string' ? c.preview.replace(/\s+/g, ' ').trim().slice(0, 110) : '',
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
        bestIndex: selectBestLyricFallback(trackMeta, candidates, { blockWordLyrics }),
      },
    };
  }

  const rows = candidates
    .map((c, i) => {
      const delta =
        trackDuration > 0 && c.duration && c.duration > 0
          ? `${c.duration}s(${c.duration - trackDuration >= 0 ? '+' : ''}${c.duration - trackDuration}s)`
          : `${c.duration ?? 0}s`;
      return `${i}|${c.sourceId || '?'}|${c.syncMode}|${delta}|${c.lineCount ?? 0}L|${c.title}|${c.artist || ''}|${c.album || ''}|${c.preview || ''}`;
    })
    .join('\n');

  const metaParts = [
    `title=${trackTitle}`,
    `artist=${trackArtist}`,
    trackAlbum ? `album=${trackAlbum}` : '',
    trackYear ? `year=${trackYear}` : '',
    trackGenre ? `genre=${trackGenre}` : '',
    `dur=${trackDuration}s`,
    trackFile ? `file=${trackFile}` : '',
  ]
    .filter(Boolean)
    .join('|');

  const syncPreferenceRule = blockWordLyrics
    ? '3) Word-synced lyrics are BLOCKED by the user. Prefer line-synced (line) > plain; avoid word-synced (word) unless no line/plain match exists.'
    : '3) Among matching versions, STRONGLY prefer word-synced (word) > line-synced (line) > plain.';

  const prompt =
    `Pick the best lyric candidate index using ALL song metadata.\n` +
    `SONG: ${metaParts}\n` +
    `Rules (in priority order):\n` +
    `1) Match the exact song title, artist, album, and version (remix/slowed/reverb/sped up/nightcore/live/acoustic/TV size/explicit/clean).\n` +
    `2) Duration must match closely (prefer small delta; reject wrong edits/TV size if full track or vice versa).\n` +
    `${syncPreferenceRule}\n` +
    `4) Prefer complete lyrics with realistic line count and clean preview matching the real song.\n` +
    `Candidates (idx|src|sync|dur(delta)|lines|title|artist|album|preview):\n` +
    rows;

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: 'Return JSON {i,r} where i is best candidate index and r is a 3-7 word reason.',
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
        : selectBestLyricFallback(trackMeta, candidates, { blockWordLyrics });
    const reason =
      parsed && typeof parsed.r === 'string' && parsed.r.trim()
        ? parsed.r.trim().slice(0, 80)
        : !blockWordLyrics && candidates[bestIndex].syncMode === 'word'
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
