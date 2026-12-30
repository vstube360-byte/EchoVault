import type { LyricLine, LyricRecord, LyricWord, TrackRecord } from '../../types/music';

export interface MakerWord {
  text: string;
  startTime: number | null;
  endTime: number | null;
  joinWithNext?: boolean;
}

export interface MakerLine {
  id: string;
  text: string;
  startTime: number | null;
  endTime: number | null;
  words: MakerWord[];
  backgroundText: string;
  backgroundStartTime: number | null;
  backgroundEndTime: number | null;
  backgroundWords: MakerWord[];
  speaker?: string;
  isBackgroundOnly?: boolean;
}

export function roundSec(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.max(0, Math.round(value * factor) / factor);
}

/**
 * Splits a lyric string into word tokens while keeping punctuation attached
 * and treating CJK/kana characters cleanly when spaces are absent.
 */
export function tokenizeLyricWords(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const spaceParts = trimmed.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];

  for (const part of spaceParts) {
    // If a chunk contains multiple CJK characters with no spaces, split per character
    // so users can tap timing on each syllable/character.
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,}/.test(part)) {
      const chars = Array.from(part);
      for (const ch of chars) {
        if (ch.trim()) tokens.push(ch);
      }
    } else {
      tokens.push(part);
    }
  }

  return tokens;
}

function isCjkChar(s: string): boolean {
  return /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]$/.test(s);
}

/**
 * Builds MakerWord tokens from text, preserving existing timestamps when
 * the token matches at the same position.
 */
export function syncWordsFromText(text: string, existing: MakerWord[] = []): MakerWord[] {
  const tokens = tokenizeLyricWords(text);
  return tokens.map((token, idx) => {
    const prev = existing[idx];
    const nextToken = tokens[idx + 1];
    const defaultJoin = nextToken ? isCjkChar(token) && isCjkChar(nextToken) : false;
    if (prev && prev.text.toLowerCase() === token.toLowerCase()) {
      return {
        text: token,
        startTime: prev.startTime,
        endTime: prev.endTime,
        ...(prev.joinWithNext ?? defaultJoin ? { joinWithNext: prev.joinWithNext ?? defaultJoin } : {}),
      };
    }
    return {
      text: token,
      startTime: null,
      endTime: null,
      ...(defaultJoin ? { joinWithNext: true } : {}),
    };
  });
}

/**
 * Reconstructs plain text from a word list respecting joinWithNext flags.
 */
export function joinMakerWordsText(words: MakerWord[]): string {
  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    out += w.text;
    if (!w.joinWithNext && i < words.length - 1) out += ' ';
  }
  return out.trim();
}

/**
 * Evenly (weighted lightly by word length) distributes word timestamps
 * across [rangeStart, rangeEnd].
 */
export function autoDistributeWordTimings(
  words: MakerWord[],
  rangeStart: number,
  rangeEnd: number
): MakerWord[] {
  if (words.length === 0) return [];
  const start = Math.max(0, rangeStart);
  const safeEnd = Math.max(start + words.length * 0.14, rangeEnd);
  const span = safeEnd - start;

  const weights = words.map((w) => Math.max(1.5, Math.min(8, w.text.length)));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = start;
  return words.map((w, idx) => {
    const dur = (weights[idx] / totalWeight) * span;
    const wStart = roundSec(cursor, 2);
    const wEnd = roundSec(idx === words.length - 1 ? safeEnd : cursor + dur, 2);
    cursor += dur;
    return {
      ...w,
      startTime: wStart,
      endTime: Math.max(roundSec(wStart + 0.08, 2), wEnd),
    };
  });
}

function parseSingleRowToSegments(rawLine: string): {
  speaker?: string;
  mainText: string;
  bgParts: string[];
  isBackgroundOnly?: boolean;
} {
  let rest = rawLine.trim();
  let speaker: string | undefined;

  // Optional speaker prefix e.g. "v1: ...", "v2: ...", "A: ..." (avoid URLs like http://)
  const speakerMatch = rest.match(/^([a-zA-Z0-9][a-zA-Z0-9 _-]{0,14}):\s+(.+)$/);
  if (speakerMatch && !/^https?$/i.test(speakerMatch[1])) {
    speaker = speakerMatch[1].trim();
    rest = speakerMatch[2].trim();
  }

  // Whole-line parenthetical background vocal e.g. "(ooh yeah)"
  if (/^\([^()]{2,}\)$/.test(rest) && !rest.includes('|')) {
    return {
      speaker,
      mainText: rest.slice(1, -1).trim(),
      bgParts: [],
      isBackgroundOnly: true,
    };
  }

  // Explicit multi-lyric separator "|" or "||" on one line
  if (rest.includes('|')) {
    const parts = rest
      .split(/\|\|?/)
      .map((p) => p.trim())
      .map((p) => (/^\([^()]+\)$/.test(p) ? p.slice(1, -1).trim() : p))
      .filter(Boolean);
    if (parts.length >= 2) {
      return {
        speaker,
        mainText: parts[0],
        bgParts: parts.slice(1),
      };
    }
  }

  // Trailing parenthetical background/harmony lyric e.g. "Hold me closer (yeah, don't go)"
  const parenMatch = rest.match(/^(.*?)\s+\(([^()]+)\)\s*$/);
  if (parenMatch && parenMatch[1].trim().length > 0) {
    return {
      speaker,
      mainText: parenMatch[1].trim(),
      bgParts: [parenMatch[2].trim()],
    };
  }

  return { speaker, mainText: rest, bgParts: [] };
}

let makerIdCounter = 0;
export function createMakerLineId(prefix = 'sync'): string {
  makerIdCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${makerIdCounter}`;
}

/**
 * Parses multi-line editor text into MakerLine records.
 * Supports:
 * - "Main lyric | Second lyric" (or "||") for multiple lyrics in one line
 * - "Main lyric (backing vocal)" for inline background lyric
 * - "v2: Lyric line" for duet/speaker alignment
 * - "(ad-lib)" for background-only lines
 * - 3+ pipe-separated phrases on one row split into main+sub plus an extra same-time overlap line
 */
export function parseMakerText(rawText: string, prevLines: MakerLine[] = []): MakerLine[] {
  const rows = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const result: MakerLine[] = [];

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const parsed = parseSingleRowToSegments(rows[rowIdx]);
    if (!parsed.mainText) continue;

    const matchPrev =
      prevLines[result.length] &&
      prevLines[result.length].text === parsed.mainText &&
      (prevLines[result.length].backgroundText || '') === (parsed.bgParts[0] || '')
        ? prevLines[result.length]
        : prevLines.find(
            (p) =>
              p.text === parsed.mainText &&
              (p.backgroundText || '') === (parsed.bgParts[0] || '') &&
              !result.some((r) => r.id === p.id)
          );

    const firstBg = parsed.bgParts[0] || '';
    const lineStart = matchPrev ? matchPrev.startTime : null;
    const lineEnd = matchPrev ? matchPrev.endTime : null;

    result.push({
      id: matchPrev?.id || createMakerLineId(`sync_${rowIdx}`),
      text: parsed.mainText,
      startTime: lineStart,
      endTime: lineEnd,
      words: matchPrev?.words?.length
        ? syncWordsFromText(parsed.mainText, matchPrev.words)
        : syncWordsFromText(parsed.mainText),
      backgroundText: firstBg,
      backgroundStartTime: firstBg ? (matchPrev?.backgroundStartTime ?? lineStart) : null,
      backgroundEndTime: firstBg ? (matchPrev?.backgroundEndTime ?? lineEnd) : null,
      backgroundWords: firstBg
        ? matchPrev?.backgroundWords?.length
          ? syncWordsFromText(firstBg, matchPrev.backgroundWords)
          : syncWordsFromText(firstBg)
        : [],
      ...(parsed.speaker ? { speaker: parsed.speaker } : matchPrev?.speaker ? { speaker: matchPrev.speaker } : {}),
      ...(parsed.isBackgroundOnly ? { isBackgroundOnly: true } : {}),
    });

    // If user put 3+ lyrics on one line with `|`, create overlapping lines at the exact same timestamp
    for (let extraIdx = 1; extraIdx < parsed.bgParts.length; extraIdx++) {
      const extraText = parsed.bgParts[extraIdx];
      result.push({
        id: createMakerLineId(`sync_${rowIdx}_ex_${extraIdx}`),
        text: extraText,
        startTime: lineStart,
        endTime: lineEnd,
        words: syncWordsFromText(extraText),
        backgroundText: '',
        backgroundStartTime: null,
        backgroundEndTime: null,
        backgroundWords: [],
        speaker: `v${Math.min(9, extraIdx + 1)}`,
      });
    }
  }

  return result;
}

/**
 * Formats MakerLine[] back into editable text preserving speaker tags,
 * background-only parens, and same-line secondary lyrics via ` | `.
 */
export function formatMakerText(lines: MakerLine[]): string {
  return lines
    .map((line) => {
      const prefix = line.speaker?.trim() ? `${line.speaker.trim()}: ` : '';
      if (line.isBackgroundOnly && !line.backgroundText.trim()) {
        return `${prefix}(${line.text})`;
      }
      const bg = line.backgroundText.trim();
      return bg ? `${prefix}${line.text} | ${bg}` : `${prefix}${line.text}`;
    })
    .join('\n');
}

/**
 * Hydrates MakerLine[] losslessly from an existing LyricRecord.
 */
export function makerLinesFromLyricRecord(existing: LyricRecord): MakerLine[] {
  return existing.lines.map((l, idx) => {
    const startTime = l.startTime >= 0 ? roundSec(l.startTime, 2) : null;
    const endTime = l.endTime > l.startTime && l.startTime >= 0 ? roundSec(l.endTime, 2) : null;
    const mainWords: MakerWord[] =
      l.words && l.words.length > 0
        ? l.words.map((w) => ({
            text: w.text,
            startTime: w.startTime >= 0 ? roundSec(w.startTime, 2) : null,
            endTime: w.endTime > w.startTime && w.startTime >= 0 ? roundSec(w.endTime, 2) : null,
            ...(w.joinWithNext ? { joinWithNext: true } : {}),
          }))
        : syncWordsFromText(l.text);

    const bgText = l.backgroundText?.trim() || '';
    const bgWords: MakerWord[] = bgText
      ? l.backgroundWords && l.backgroundWords.length > 0
        ? l.backgroundWords.map((w) => ({
            text: w.text,
            startTime: w.startTime >= 0 ? roundSec(w.startTime, 2) : null,
            endTime: w.endTime > w.startTime && w.startTime >= 0 ? roundSec(w.endTime, 2) : null,
            ...(w.joinWithNext ? { joinWithNext: true } : {}),
          }))
        : syncWordsFromText(bgText)
      : [];

    const bgStart =
      bgText && typeof l.backgroundStartTime === 'number' && l.backgroundStartTime >= 0
        ? roundSec(l.backgroundStartTime, 2)
        : bgText && l.backgroundWords?.[0]?.startTime !== undefined
          ? roundSec(l.backgroundWords[0].startTime, 2)
          : bgText
            ? startTime
            : null;

    const bgEnd =
      bgText && typeof l.backgroundEndTime === 'number' && l.backgroundEndTime > 0
        ? roundSec(l.backgroundEndTime, 2)
        : bgText && l.backgroundWords?.length
          ? roundSec(l.backgroundWords[l.backgroundWords.length - 1].endTime, 2)
          : null;

    return {
      id: l.id || `sync_${idx}`,
      text: l.text,
      startTime,
      endTime,
      words: mainWords,
      backgroundText: bgText,
      backgroundStartTime: bgStart,
      backgroundEndTime: bgEnd,
      backgroundWords: bgWords,
      ...(l.speaker ? { speaker: l.speaker } : {}),
      ...(l.isBackgroundOnly ? { isBackgroundOnly: true } : {}),
    };
  });
}

function finalizeLyricWords(
  makerWords: MakerWord[],
  fallbackStart: number,
  fallbackEnd: number,
  isBackground: boolean
): LyricWord[] | undefined {
  const timedCount = makerWords.filter((w) => w.startTime !== null).length;
  if (timedCount === 0) return undefined;

  const working = makerWords.map((w) => ({ ...w }));
  // Fill any untimed words between timed neighbors smoothly so karaoke sweep never jumps backwards.
  const firstTimedIdx = working.findIndex((w) => w.startTime !== null);
  let lastKnownStart = firstTimedIdx >= 0 ? working[firstTimedIdx].startTime! : fallbackStart;

  const resolved: LyricWord[] = [];
  for (let i = 0; i < working.length; i++) {
    const w = working[i];
    let ws = w.startTime;
    if (ws === null) {
      // Find next timed word to interpolate cleanly
      let nextIdx = -1;
      for (let j = i + 1; j < working.length; j++) {
        if (working[j].startTime !== null) {
          nextIdx = j;
          break;
        }
      }
      if (nextIdx >= 0) {
        const nextStart = working[nextIdx].startTime!;
        const gapCount = nextIdx - i + 1;
        ws = lastKnownStart + Math.max(0.08, (nextStart - lastKnownStart) / gapCount);
      } else {
        ws = Math.min(Math.max(lastKnownStart + 0.12, fallbackStart), fallbackEnd - 0.08);
      }
    }

    if (i > 0 && ws < resolved[i - 1].startTime + 0.02) {
      ws = resolved[i - 1].startTime + 0.02;
    }

    const nextTimed = working.slice(i + 1).find((nw) => nw.startTime !== null);
    let we =
      w.endTime !== null && w.endTime > ws
        ? w.endTime
        : nextTimed && nextTimed.startTime !== null && nextTimed.startTime > ws
          ? nextTimed.startTime
          : Math.max(ws + 0.25, fallbackEnd);

    if (we <= ws) we = ws + 0.08;
    lastKnownStart = ws;

    resolved.push({
      text: w.text,
      startTime: roundSec(ws, 3),
      endTime: roundSec(we, 3),
      ...(w.joinWithNext ? { joinWithNext: true } : {}),
      ...(isBackground ? { isBackground: true } : {}),
    });
  }

  // Clamp previous endTime so words never overlap weirdly unless explicitly extended past next start
  for (let i = 0; i < resolved.length - 1; i++) {
    if (resolved[i].endTime > resolved[i + 1].startTime + 0.01) {
      resolved[i].endTime = Math.max(
        roundSec(resolved[i].startTime + 0.06, 3),
        roundSec(resolved[i + 1].startTime, 3)
      );
    }
  }

  return resolved;
}

export function detectMakerSyncMode(lines: MakerLine[]): 'word' | 'line' | 'plain' {
  const hasWord = lines.some(
    (l) =>
      l.words.some((w) => w.startTime !== null) ||
      l.backgroundWords.some((w) => w.startTime !== null)
  );
  if (hasWord) return 'word';
  const hasLine = lines.some((l) => l.startTime !== null || l.backgroundStartTime !== null);
  return hasLine ? 'line' : 'plain';
}

/**
 * Compiles MakerLine[] into a full LyricRecord compatible with all EchoVault players and exporters.
 */
export function buildLyricRecordFromMaker(lines: MakerLine[], track: TrackRecord): LyricRecord {
  const syncMode = detectMakerSyncMode(lines);

  const builtEntries = lines.map((item, idx) => {
    const firstWordStart = item.words.find((w) => w.startTime !== null)?.startTime ?? null;
    const effectiveLineStart =
      item.startTime !== null
        ? item.startTime
        : firstWordStart !== null
          ? firstWordStart
          : -1;

    const nextTimed = lines.slice(idx + 1).find((n) => {
      const ns = n.startTime ?? n.words.find((w) => w.startTime !== null)?.startTime ?? null;
      return ns !== null && (effectiveLineStart < 0 || ns > effectiveLineStart + 0.05);
    });
    const nextStart = nextTimed
      ? (nextTimed.startTime ??
        nextTimed.words.find((w) => w.startTime !== null)?.startTime ??
        null)
      : null;

    const lastWordEnd = item.words.reduce<number | null>(
      (max, w) => (w.endTime !== null ? (max === null ? w.endTime : Math.max(max, w.endTime)) : max),
      null
    );

    const end =
      effectiveLineStart >= 0
        ? item.endTime !== null && item.endTime > effectiveLineStart
          ? item.endTime
          : lastWordEnd !== null && lastWordEnd > effectiveLineStart
            ? lastWordEnd
            : nextStart !== null
              ? Math.max(effectiveLineStart + 0.3, nextStart)
              : Math.max(track.duration || 0, effectiveLineStart + 3.5)
        : -1;

    const words =
      syncMode === 'word' && effectiveLineStart >= 0
        ? finalizeLyricWords(item.words, effectiveLineStart, end, Boolean(item.isBackgroundOnly))
        : undefined;

    const finalStart =
      words && words.length > 0 && item.startTime === null ? words[0].startTime : effectiveLineStart;
    const finalEnd =
      words && words.length > 0 ? Math.max(end, words[words.length - 1].endTime) : end;

    const bgText = item.backgroundText.trim();
    const bgFirstWord = item.backgroundWords.find((w) => w.startTime !== null)?.startTime ?? null;
    const bgStart = bgText
      ? (item.backgroundStartTime ?? bgFirstWord ?? (finalStart >= 0 ? finalStart : null))
      : null;
    const bgLastWordEnd = item.backgroundWords.reduce<number | null>(
      (max, w) => (w.endTime !== null ? (max === null ? w.endTime : Math.max(max, w.endTime)) : max),
      null
    );
    const bgEnd =
      bgText && bgStart !== null
        ? item.backgroundEndTime !== null && item.backgroundEndTime > bgStart
          ? item.backgroundEndTime
          : bgLastWordEnd !== null && bgLastWordEnd > bgStart
            ? bgLastWordEnd
            : Math.max(bgStart + 0.5, finalEnd)
        : null;

    const bgWords =
      bgText && syncMode === 'word' && bgStart !== null && bgEnd !== null
        ? finalizeLyricWords(item.backgroundWords, bgStart, bgEnd, true)
        : undefined;

    const line: LyricLine = {
      id: item.id || `manual_${idx}`,
      startTime: finalStart >= 0 ? roundSec(finalStart, 3) : -1,
      endTime: finalStart >= 0 ? roundSec(Math.max(finalStart + 0.25, finalEnd), 3) : -1,
      text: item.text,
      ...(item.speaker?.trim() ? { speaker: item.speaker.trim() } : {}),
      ...(item.isBackgroundOnly ? { isBackgroundOnly: true } : {}),
      ...(words && words.length > 0 ? { words } : {}),
      ...(bgText
        ? {
            backgroundText: bgText,
            ...(bgStart !== null ? { backgroundStartTime: roundSec(bgStart, 3) } : {}),
            ...(bgEnd !== null ? { backgroundEndTime: roundSec(bgEnd, 3) } : {}),
            ...(bgWords && bgWords.length > 0 ? { backgroundWords: bgWords } : {}),
          }
        : {}),
    };

    return { order: idx, line };
  });

  if (syncMode !== 'plain') {
    builtEntries.sort((a, b) => {
      if (a.line.startTime < 0 && b.line.startTime < 0) return a.order - b.order;
      if (a.line.startTime < 0) return 1;
      if (b.line.startTime < 0) return -1;
      const diff = a.line.startTime - b.line.startTime;
      return Math.abs(diff) > 0.001 ? diff : a.order - b.order;
    });
  }

  const builtLines = builtEntries.map((e) => e.line);
  const serialized = JSON.stringify(builtLines);

  return {
    trackId: track.id,
    format: syncMode !== 'plain' ? 'synced' : 'txt',
    syncMode,
    offsetMs: 0,
    fileName: `${track.title}.${syncMode !== 'plain' ? 'lrc' : 'txt'}`,
    rawSize: new Blob([serialized]).size,
    updatedAt: Date.now(),
    lines: builtLines,
    metadata: {
      title: track.title,
      artist: track.artist,
      album: track.album,
    },
  };
}
