import { LyricWord } from '../../types/music';

export const MAX_LYRIC_BYTES = 2 * 1024 * 1024; // 2 MB hard safety cap

export const CJK_KANA_HANGUL_RE =
  /[\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF]/;
export const SMALL_KANA_OR_CLOSING_PUNCT_RE =
  /^[ぁぃぅぇぉゃゅょゎっァィゥェォャュョヮッヵヶー.,!?;:'"’”)\]~。、，！？「」『』）】]$/;
export const STRUCTURAL_PAREN_RE =
  /^(?:verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|interlude|instrumental|solo|ad-?lib|x?\d+x?|repeat(?:\s+\d+x)?)$/i;

export interface RawSyllableToken {
  text: string;
  joinWithNext: boolean;
}

export function sanitizeText(raw: string): string {
  // Strip C0 control chars (except spaces/tabs) and normalize whitespace
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips DOCTYPE / ENTITY / processing instructions before XML DOMParser
 * to guard against XML entity expansion / XXE attacks.
 */
export function sanitizeXmlSource(rawXml: string): string {
  if (rawXml.length > MAX_LYRIC_BYTES) {
    throw new Error('Lyric file exceeds the 2 MB safety limit.');
  }
  return rawXml
    .replace(/<!DOCTYPE[\s\S]*?(?:\]>|>)/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
}

export function stripControlCharsPreserveSpaces(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/**
 * Parses TTML time expressions:
 * - HH:MM:SS.mmm or MM:SS.mmm
 * - offset-time: "12.5s", "1500ms", "1.2m"
 */
export function parseTimeExpression(expr: string | null | undefined): number | null {
  if (!expr) return null;
  const trimmed = expr.trim();
  if (!trimmed) return null;

  // Offset formats
  const msMatch = trimmed.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (msMatch) return parseFloat(msMatch[1]) / 1000;

  const sMatch = trimmed.match(/^(\d+(?:\.\d+)?)s$/i);
  if (sMatch) return parseFloat(sMatch[1]);

  const mMatch = trimmed.match(/^(\d+(?:\.\d+)?)m$/i);
  if (mMatch) return parseFloat(mMatch[1]) * 60;

  // Clock formats: HH:MM:SS.mmm or MM:SS.mmm or MM:SS,mmm
  const clockMatch = trimmed.match(
    /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/
  );
  if (clockMatch) {
    const hours = clockMatch[1] ? parseInt(clockMatch[1], 10) : 0;
    const mins = parseInt(clockMatch[2], 10);
    const secs = parseInt(clockMatch[3], 10);
    const fracStr = clockMatch[4] || '0';
    const frac = parseInt(fracStr.padEnd(3, '0'), 10) / 1000;
    return hours * 3600 + mins * 60 + secs + frac;
  }

  return null;
}

export function splitChunkIntoSyllableTokens(chunk: string): RawSyllableToken[] {
  const clean = sanitizeText(chunk);
  if (!clean) return [];

  if (!CJK_KANA_HANGUL_RE.test(clean)) {
    return [{ text: clean, joinWithNext: false }];
  }

  const chars = Array.from(clean);
  const parts: string[] = [];

  for (const ch of chars) {
    if (parts.length > 0 && SMALL_KANA_OR_CLOSING_PUNCT_RE.test(ch)) {
      parts[parts.length - 1] += ch;
    } else if (
      parts.length > 0 &&
      /^[A-Za-z0-9'’\-]+$/.test(parts[parts.length - 1]) &&
      /^[A-Za-z0-9'’\-]$/.test(ch)
    ) {
      // Keep embedded Latin/digit runs inside mixed CJK chunks intact as single words
      parts[parts.length - 1] += ch;
    } else {
      parts.push(ch);
    }
  }

  return parts.map((text, idx) => ({
    text,
    joinWithNext: idx < parts.length - 1,
  }));
}

export function splitTextIntoWordSyllableTokens(rawText: string): RawSyllableToken[] {
  const clean = sanitizeText(rawText);
  if (!clean) return [];
  const spaceChunks = clean.split(' ').filter(Boolean);
  const result: RawSyllableToken[] = [];

  for (const chunk of spaceChunks) {
    result.push(...splitChunkIntoSyllableTokens(chunk));
  }
  return result;
}

export function computeTokenWeight(text: string): number {
  const coreLen = text.replace(/[^\p{L}\p{N}]/gu, '').length;
  const punctPause = /[,.!?;:。、，！？]$/.test(text) ? 0.45 : 0;
  return Math.max(0.7, coreLen * 0.65 + 0.85) + punctPause;
}

export function distributeWordTimestamps(
  tokens: RawSyllableToken[],
  startTime: number,
  endTime: number,
  isBackground = false
): LyricWord[] {
  if (tokens.length === 0) return [];
  const safeStart = Math.max(0, startTime);
  const minTotalDur = Math.max(0.18, tokens.length * 0.06);
  const safeEnd = Math.max(safeStart + minTotalDur, endTime);
  const totalDur = safeEnd - safeStart;

  const weights = tokens.map((t) => computeTokenWeight(t.text));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || tokens.length;

  let cursor = safeStart;
  return tokens.map((tok, idx) => {
    const share = (weights[idx] / totalWeight) * totalDur;
    const wStart = cursor;
    const wEnd = idx === tokens.length - 1 ? safeEnd : Math.max(wStart + 0.04, cursor + share);
    cursor = wEnd;
    return {
      text: tok.text,
      startTime: wStart,
      endTime: wEnd,
      ...(tok.joinWithNext ? { joinWithNext: true } : {}),
      ...(isBackground ? { isBackground: true } : {}),
    };
  });
}

export function subdivideMultiWordTokens(tokens: LyricWord[], isBackground = false): LyricWord[] {
  const out: LyricWord[] = [];
  for (const w of tokens) {
    const clean = sanitizeText(w.text);
    if (!clean) continue;

    const pieces = splitTextIntoWordSyllableTokens(clean);
    if (pieces.length <= 1) {
      out.push({
        text: clean,
        startTime: Math.max(0, w.startTime),
        endTime: Math.max(Math.max(0, w.startTime) + 0.05, w.endTime),
        ...(w.joinWithNext ? { joinWithNext: true } : {}),
        ...(isBackground || w.isBackground ? { isBackground: true } : {}),
      });
      continue;
    }

    const sub = distributeWordTimestamps(
      pieces,
      w.startTime,
      w.endTime,
      Boolean(isBackground || w.isBackground)
    );
    if (w.joinWithNext && sub.length > 0) {
      sub[sub.length - 1].joinWithNext = true;
    }
    out.push(...sub);
  }
  return out;
}

export function normalizePhraseWordTimings(words: LyricWord[]): LyricWord[] {
  if (words.length === 0) return words;
  const normalized = words.map((w) => ({
    ...w,
    startTime: Math.max(0, w.startTime),
    endTime: Math.max(Math.max(0, w.startTime) + 0.05, w.endTime),
  }));

  for (let i = 0; i < normalized.length - 1; i++) {
    const cur = normalized[i];
    const next = normalized[i + 1];
    const gap = next.startTime - cur.endTime;
    if (gap > 0 && gap <= 0.14) {
      // Bridge micro-gaps within continuous singing so highlight sweeps smoothly without flickering dim
      cur.endTime = next.startTime;
    } else if (cur.endTime > next.startTime + 0.25) {
      cur.endTime = Math.max(cur.startTime + 0.05, next.startTime);
    }
  }
  return normalized;
}

export function joinWordsToDisplayText(words: LyricWord[]): string {
  if (words.length === 0) return '';
  let out = '';
  for (let i = 0; i < words.length; i++) {
    out += words[i].text;
    if (!words[i].joinWithNext && i < words.length - 1) {
      out += ' ';
    }
  }
  return sanitizeText(out);
}

export function formatLrcTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${cs
    .toString()
    .padStart(2, '0')}`;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatClockTime(sec: number, separator: '.' | ','): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.floor((clamped - Math.floor(clamped)) * 1000);
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')}${separator}${ms.toString().padStart(3, '0')}`;
}
