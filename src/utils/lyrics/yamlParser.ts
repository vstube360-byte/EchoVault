import YAML from 'yaml';
import { LyricLine, LyricRecord, LyricSyncMode, LyricWord } from '../../types/music';
import {
  buildLineWithSynthesizedBgAndWords,
  extractParentheticalBgFromWords,
} from './backgroundVocals';
import {
  distributeWordTimestamps,
  joinWordsToDisplayText,
  MAX_LYRIC_BYTES,
  normalizePhraseWordTimings,
  parseTimeExpression,
  sanitizeText,
  splitTextIntoWordSyllableTokens,
  subdivideMultiWordTokens,
} from './textAndTiming';

type YamlObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is YamlObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function parseTimestampSec(
  obj: YamlObject,
  secKeys: readonly string[],
  msKeys: readonly string[]
): number | null {
  for (const key of msKeys) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null) {
      const val = obj[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        return Math.max(0, val / 1000);
      }
      if (typeof val === 'string') {
        const parsedNum = Number(val.trim());
        if (Number.isFinite(parsedNum)) return Math.max(0, parsedNum / 1000);
        const expr = parseTimeExpression(val);
        if (expr !== null) return Math.max(0, expr);
      }
    }
  }

  for (const key of secKeys) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null) {
      const val = obj[key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        return Math.max(0, val);
      }
      if (typeof val === 'string') {
        const trimmed = val.trim();
        const expr = parseTimeExpression(trimmed);
        if (expr !== null) return Math.max(0, expr);
        const num = Number(trimmed);
        if (Number.isFinite(num)) return Math.max(0, num);
      }
    }
  }

  return null;
}

function parseDurationSec(obj: YamlObject): number | null {
  return parseTimestampSec(obj, ['duration', 'dur'], ['durationMs', 'duration_ms', 'durMs']);
}

function parseWordList(rawWords: unknown, fallbackStart: number, isBgDefault: boolean): LyricWord[] {
  if (!Array.isArray(rawWords)) return [];
  const words: LyricWord[] = [];

  for (const item of rawWords) {
    if (!isPlainObject(item)) continue;
    const rawText = asString(item.text ?? item.word ?? item.syllable ?? item.value);
    const text = rawText ? sanitizeText(rawText) : '';
    if (!text) continue;

    const wStart =
      parseTimestampSec(
        item,
        ['start', 'startTime', 'start_time', 'time', 't'],
        ['startMs', 'start_ms', 'timeMs', 'time_ms']
      ) ?? (words.length > 0 ? words[words.length - 1].endTime : fallbackStart);

    const wEndExplicit = parseTimestampSec(
      item,
      ['end', 'endTime', 'end_time'],
      ['endMs', 'end_ms']
    );
    const wDur = parseDurationSec(item);
    const wEnd =
      wEndExplicit !== null
        ? Math.max(wStart + 0.04, wEndExplicit)
        : wDur !== null
          ? Math.max(wStart + 0.04, wStart + wDur)
          : Math.max(wStart + 0.04, wStart + 0.25);

    const joinRaw = item.joinWithNext ?? item.join_with_next ?? item.join;
    const isBgRaw = item.isBackground ?? item.is_background ?? item.background ?? item.bg;

    words.push({
      text,
      startTime: wStart,
      endTime: wEnd,
      ...(joinRaw === true ? { joinWithNext: true } : {}),
      ...(isBgDefault || isBgRaw === true ? { isBackground: true } : {}),
    });
  }

  return words;
}

function parseOffsetMs(obj: YamlObject): number | undefined {
  const rawMs = obj.offsetMs ?? obj.offset_ms;
  if (typeof rawMs === 'number' && Number.isFinite(rawMs)) {
    return Math.round(rawMs);
  }
  const rawSec = obj.offset;
  if (typeof rawSec === 'number' && Number.isFinite(rawSec)) {
    return Math.round(rawSec * 1000);
  }
  if (typeof rawSec === 'string') {
    const trimmed = rawSec.trim();
    const expr = parseTimeExpression(trimmed);
    if (expr !== null) return Math.round(expr * 1000);
    const num = Number(trimmed);
    if (Number.isFinite(num)) return Math.round(num);
  }
  return undefined;
}

export function parseYaml(
  rawText: string,
  trackDuration = 180
): {
  lines: LyricLine[];
  syncMode: LyricSyncMode;
  metadata?: LyricRecord['metadata'];
  offsetMs?: number;
} {
  if (rawText.length > MAX_LYRIC_BYTES) {
    throw new Error('Lyric file exceeds the 2 MB size limit.');
  }

  let doc: unknown;
  try {
    doc = YAML.parse(rawText, {
      schema: 'core',
      maxAliasCount: 25,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid YAML syntax.';
    throw new Error(`Could not parse YAML lyrics: ${detail}`);
  }

  const metadata: NonNullable<LyricRecord['metadata']> = {};
  let offsetMs: number | undefined;
  let rawLines: unknown[] = [];

  if (Array.isArray(doc)) {
    rawLines = doc;
  } else if (isPlainObject(doc)) {
    const metaObj = isPlainObject(doc.metadata)
      ? doc.metadata
      : isPlainObject(doc.meta)
        ? doc.meta
        : null;

    if (metaObj) {
      const title = asString(metaObj.title);
      const artist = asString(metaObj.artist);
      const album = asString(metaObj.album);
      if (title?.trim()) metadata.title = sanitizeText(title);
      if (artist?.trim()) metadata.artist = sanitizeText(artist);
      if (album?.trim()) metadata.album = sanitizeText(album);
      offsetMs = parseOffsetMs(metaObj);
    }

    if (!metadata.title) {
      const t = asString(doc.title);
      if (t?.trim()) metadata.title = sanitizeText(t);
    }
    if (!metadata.artist) {
      const a = asString(doc.artist);
      if (a?.trim()) metadata.artist = sanitizeText(a);
    }
    if (!metadata.album) {
      const al = asString(doc.album);
      if (al?.trim()) metadata.album = sanitizeText(al);
    }
    if (offsetMs === undefined) {
      offsetMs = parseOffsetMs(doc);
    }

    if (Array.isArray(doc.lines)) {
      rawLines = doc.lines;
    } else if (Array.isArray(doc.lyrics)) {
      rawLines = doc.lyrics;
    } else if (typeof doc.lyrics === 'string') {
      rawLines = doc.lyrics
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
    } else {
      throw new Error('YAML lyrics file must contain a "lines" or "lyrics" list.');
    }
  } else {
    throw new Error('YAML lyrics file must be an object or a list of lyric lines.');
  }

  let hasWordSync = false;
  let hasAnyTiming = false;

  interface DraftLine {
    line: LyricLine;
    hasExplicitEnd: boolean;
    hasNativeWords: boolean;
  }

  const drafts: DraftLine[] = [];

  for (const entry of rawLines) {
    if (typeof entry === 'string') {
      const text = sanitizeText(entry);
      if (!text) continue;
      drafts.push({
        line: {
          id: `yaml_${drafts.length}`,
          startTime: -1,
          endTime: -1,
          text,
        },
        hasExplicitEnd: false,
        hasNativeWords: false,
      });
      continue;
    }

    if (!isPlainObject(entry)) continue;

    const rawStart = parseTimestampSec(
      entry,
      ['start', 'startTime', 'start_time', 'time', 't'],
      ['startMs', 'start_ms', 'timeMs', 'time_ms']
    );
    const rawEnd = parseTimestampSec(
      entry,
      ['end', 'endTime', 'end_time'],
      ['endMs', 'end_ms']
    );
    const rawDur = parseDurationSec(entry);

    const isBgOnly =
      entry.isBackgroundOnly === true ||
      entry.is_background_only === true ||
      entry.backgroundOnly === true;
    const speaker = asString(entry.speaker ?? entry.agent);
    const romanized = asString(entry.romanized);
    const backgroundRomanized = asString(
      entry.backgroundRomanized ?? entry.background_romanized
    );
    const bgTextRaw = asString(
      entry.backgroundText ?? entry.background_text ?? entry.background ?? entry.bg
    );
    const bgText = bgTextRaw ? sanitizeText(bgTextRaw) : undefined;

    const rawWordSource = entry.words ?? entry.syllables ?? entry.tokens;
    const rawBgWordSource =
      entry.backgroundWords ?? entry.background_words ?? entry.bgWords ?? entry.bg_words;

    const fallbackStart = rawStart ?? 0;
    let parsedMainWords = parseWordList(rawWordSource, fallbackStart, isBgOnly);
    let parsedBgWords = parseWordList(rawBgWordSource, fallbackStart, true);

    const rawLineText = asString(entry.text ?? entry.lyric ?? entry.line ?? entry.content);
    const sanitizedText = rawLineText ? sanitizeText(rawLineText) : '';

    const hasNativeWords = parsedMainWords.length > 0;
    if (hasNativeWords) {
      hasWordSync = true;
      hasAnyTiming = true;
    }

    const startTime =
      rawStart !== null
        ? rawStart
        : hasNativeWords
          ? parsedMainWords[0].startTime
          : -1;

    if (startTime >= 0) {
      hasAnyTiming = true;
    }

    let endTime = -1;
    let hasExplicitEnd = false;
    if (startTime >= 0) {
      if (rawEnd !== null) {
        endTime = Math.max(startTime + 0.15, rawEnd);
        hasExplicitEnd = true;
      } else if (rawDur !== null) {
        endTime = Math.max(startTime + 0.15, startTime + rawDur);
        hasExplicitEnd = true;
      } else if (hasNativeWords) {
        const lastMainEnd = parsedMainWords[parsedMainWords.length - 1].endTime;
        const lastBgEnd =
          parsedBgWords.length > 0 ? parsedBgWords[parsedBgWords.length - 1].endTime : 0;
        endTime = Math.max(startTime + 0.25, lastMainEnd, lastBgEnd);
      } else {
        endTime = startTime + 3.2;
      }
    }

    if (hasNativeWords) {
      let mainWords = subdivideMultiWordTokens(parsedMainWords, isBgOnly);
      let bgWords =
        parsedBgWords.length > 0 ? subdivideMultiWordTokens(parsedBgWords, true) : [];
      let wholeBg = isBgOnly;

      if (bgWords.length === 0 && !bgText && !wholeBg) {
        const extracted = extractParentheticalBgFromWords(mainWords);
        mainWords = extracted.mainWords;
        bgWords = extracted.bgWords;
        if (extracted.isWholeLineBg) wholeBg = true;
      }

      mainWords = normalizePhraseWordTimings(mainWords);
      bgWords = normalizePhraseWordTimings(bgWords);

      const lineText = joinWordsToDisplayText(mainWords) || sanitizedText;
      if (!lineText) continue;

      if (bgWords.length === 0 && bgText && startTime >= 0) {
        const bgStart =
          parseTimestampSec(
            entry,
            ['backgroundStartTime', 'background_start_time', 'bgStart'],
            ['backgroundStartMs', 'bgStartMs']
          ) ?? startTime;
        const bgEnd =
          parseTimestampSec(
            entry,
            ['backgroundEndTime', 'background_end_time', 'bgEnd'],
            ['backgroundEndMs', 'bgEndMs']
          ) ?? endTime;
        bgWords = normalizePhraseWordTimings(
          distributeWordTimestamps(splitTextIntoWordSyllableTokens(bgText), bgStart, bgEnd, true)
        );
      }

      const bgStartTime =
        bgWords.length > 0
          ? bgWords[0].startTime
          : parseTimestampSec(
              entry,
              ['backgroundStartTime', 'background_start_time', 'bgStart'],
              ['backgroundStartMs', 'bgStartMs']
            ) ?? undefined;
      const bgEndTime =
        bgWords.length > 0
          ? bgWords[bgWords.length - 1].endTime
          : parseTimestampSec(
              entry,
              ['backgroundEndTime', 'background_end_time', 'bgEnd'],
              ['backgroundEndMs', 'bgEndMs']
            ) ?? undefined;

      drafts.push({
        line: {
          id: `yaml_${drafts.length}`,
          startTime,
          endTime: Math.max(
            endTime,
            mainWords.length > 0 ? mainWords[mainWords.length - 1].endTime : 0,
            bgWords.length > 0 ? bgWords[bgWords.length - 1].endTime : 0
          ),
          text: lineText,
          words: mainWords,
          ...(bgWords.length > 0
            ? {
                backgroundText: bgText || joinWordsToDisplayText(bgWords),
                backgroundWords: bgWords,
                backgroundStartTime: bgStartTime,
                backgroundEndTime: bgEndTime,
              }
            : bgText
              ? {
                  backgroundText: bgText,
                  ...(bgStartTime !== undefined ? { backgroundStartTime: bgStartTime } : {}),
                  ...(bgEndTime !== undefined ? { backgroundEndTime: bgEndTime } : {}),
                }
              : {}),
          ...(speaker?.trim() ? { speaker: sanitizeText(speaker) } : {}),
          ...(wholeBg ? { isBackgroundOnly: true } : {}),
          ...(romanized?.trim() ? { romanized: sanitizeText(romanized) } : {}),
          ...(backgroundRomanized?.trim()
            ? { backgroundRomanized: sanitizeText(backgroundRomanized) }
            : {}),
        },
        hasExplicitEnd,
        hasNativeWords: true,
      });
      continue;
    }

    if (!sanitizedText) continue;

    drafts.push({
      line: {
        id: `yaml_${drafts.length}`,
        startTime,
        endTime,
        text: sanitizedText,
        ...(bgText ? { backgroundText: bgText } : {}),
        ...(speaker?.trim() ? { speaker: sanitizeText(speaker) } : {}),
        ...(isBgOnly ? { isBackgroundOnly: true } : {}),
        ...(romanized?.trim() ? { romanized: sanitizeText(romanized) } : {}),
        ...(backgroundRomanized?.trim()
          ? { backgroundRomanized: sanitizeText(backgroundRomanized) }
          : {}),
      },
      hasExplicitEnd,
      hasNativeWords: false,
    });
  }

  if (drafts.length === 0) {
    throw new Error('No lyric lines found in YAML file.');
  }

  if (hasAnyTiming) {
    drafts.sort((a, b) => a.line.startTime - b.line.startTime);
  }

  const finalLines: LyricLine[] = drafts.map((draft, idx) => {
    const item = draft.line;
    if (!hasAnyTiming || item.startTime < 0) {
      return {
        ...item,
        id: `yaml_${idx}`,
        startTime: -1,
        endTime: -1,
      };
    }

    const nextStart =
      idx < drafts.length - 1 && drafts[idx + 1].line.startTime > item.startTime
        ? drafts[idx + 1].line.startTime
        : Math.max(trackDuration, item.startTime + 4);

    const computedEnd = draft.hasExplicitEnd
      ? item.endTime
      : Math.max(item.startTime + 0.4, Math.min(nextStart, item.endTime > item.startTime ? item.endTime : nextStart));

    if (draft.hasNativeWords && item.words && item.words.length > 0) {
      return {
        ...item,
        id: `yaml_${idx}`,
        endTime: Math.max(item.endTime, computedEnd),
      };
    }

    const lineEnd = draft.hasExplicitEnd
      ? Math.max(item.startTime + 0.35, item.endTime)
      : Math.max(item.startTime + 0.35, nextStart);
    const fullRawText = item.backgroundText ? `${item.text} (${item.backgroundText})` : item.text;
    const built = buildLineWithSynthesizedBgAndWords({
      id: `yaml_${idx}`,
      startTime: item.startTime,
      endTime: lineEnd,
      rawText: fullRawText,
      speaker: item.speaker,
    });
    if (!built) {
      return { ...item, id: `yaml_${idx}`, endTime: lineEnd };
    }
    return {
      ...built,
      ...(item.isBackgroundOnly ? { isBackgroundOnly: true } : {}),
      ...(item.romanized ? { romanized: item.romanized } : {}),
      ...(item.backgroundRomanized ? { backgroundRomanized: item.backgroundRomanized } : {}),
    };
  });

  const syncMode: LyricSyncMode = hasWordSync
    ? 'word'
    : hasAnyTiming
      ? 'line'
      : 'plain';

  return {
    lines: finalLines,
    syncMode,
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
    ...(offsetMs !== undefined ? { offsetMs } : {}),
  };
}
