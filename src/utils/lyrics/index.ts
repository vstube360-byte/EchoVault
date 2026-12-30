import {
  LyricFormat,
  LyricLine,
  LyricRecord,
  LyricSyncMode,
  TrackRecord,
} from '../../types/music';
import { applyOfflineRomanization } from '../romanize';
import {
  buildLineWithSynthesizedBgAndWords,
  extractParentheticalBgFromPlainText,
  extractParentheticalBgFromWords,
} from './backgroundVocals';
import { parseLrc, parsePlainTxt, parseSrt, parseTtml, parseYrc } from './parsers';
import { parseYaml } from './yamlParser';
import {
  CJK_KANA_HANGUL_RE,
  distributeWordTimestamps,
  joinWordsToDisplayText,
  MAX_LYRIC_BYTES,
  normalizePhraseWordTimings,
  splitTextIntoWordSyllableTokens,
  subdivideMultiWordTokens,
} from './textAndTiming';

export { parseTimeExpression, formatLrcTimestamp } from './textAndTiming';
export {
  exportLyricsToLrc,
  exportLyricsToTtml,
  exportLyricsToYaml,
  exportLyricsToSrt,
  exportLyricsToTxt,
  downloadLyricsFile,
} from './exporters';
export type { LyricDownloadFormat } from './exporters';

/**
 * Ensures any LyricRecord (including older records already saved in IndexedDB)
 * has clean Main Vocal vs. Secondary Background Vocal separation and guaranteed
 * start/end timestamps on every word or syllable. Idempotent and pure.
 */
export function ensureStructuredLyricRecord(lyric: LyricRecord): LyricRecord {
  if (!lyric.lines || lyric.lines.length === 0) return lyric;

  let changed = false;
  const nextLines: LyricLine[] = lyric.lines.map((line) => {
    if (lyric.syncMode === 'plain' || line.startTime < 0) {
      if (line.backgroundText !== undefined || line.isBackgroundOnly) return line;
      const split = extractParentheticalBgFromPlainText(line.text);
      if (split.bgText || split.isWholeLineBg) {
        changed = true;
        return {
          ...line,
          text: split.mainText,
          ...(split.bgText ? { backgroundText: split.bgText } : {}),
          ...(split.isWholeLineBg ? { isBackgroundOnly: true } : {}),
        };
      }
      return line;
    }

    // Line has native or previously stored word tokens
    if (line.words && line.words.length > 0) {
      const hasMultiWord = line.words.some(
        (w) => /\s/.test(w.text.trim()) || (CJK_KANA_HANGUL_RE.test(w.text) && Array.from(w.text).length > 2)
      );
      const hasUnextractedParen =
        !line.backgroundText &&
        !line.isBackgroundOnly &&
        /[(\（].*[)\）]/.test(line.text);

      if (
        !hasMultiWord &&
        !hasUnextractedParen &&
        (!line.backgroundText || (line.backgroundWords && line.backgroundWords.length > 0))
      ) {
        return line;
      }

      changed = true;
      let mainWords = subdivideMultiWordTokens(line.words, Boolean(line.isBackgroundOnly));
      let bgWords = line.backgroundWords ? subdivideMultiWordTokens(line.backgroundWords, true) : [];
      let isWholeLineBg = Boolean(line.isBackgroundOnly);

      if (bgWords.length === 0 && hasUnextractedParen) {
        const extracted = extractParentheticalBgFromWords(mainWords);
        mainWords = extracted.mainWords;
        bgWords = extracted.bgWords;
        if (extracted.isWholeLineBg) isWholeLineBg = true;
      }

      mainWords = normalizePhraseWordTimings(mainWords);
      bgWords = normalizePhraseWordTimings(bgWords);

      return {
        ...line,
        text: joinWordsToDisplayText(mainWords) || line.text,
        words: mainWords,
        ...(bgWords.length > 0
          ? {
              backgroundText: joinWordsToDisplayText(bgWords),
              backgroundWords: bgWords,
              backgroundStartTime: bgWords[0].startTime,
              backgroundEndTime: bgWords[bgWords.length - 1].endTime,
            }
          : line.backgroundText && (!bgWords || bgWords.length === 0)
            ? {
                backgroundWords: normalizePhraseWordTimings(
                  distributeWordTimestamps(
                    splitTextIntoWordSyllableTokens(line.backgroundText),
                    line.backgroundStartTime ?? line.startTime,
                    line.backgroundEndTime ?? line.endTime,
                    true
                  )
                ),
              }
            : {}),
        ...(isWholeLineBg ? { isBackgroundOnly: true } : {}),
      };
    }

    // Synced line without words yet -> extract bg vocal & derive per-word/syllable timestamps
    changed = true;
    const built = buildLineWithSynthesizedBgAndWords({
      id: line.id,
      startTime: line.startTime,
      endTime: line.endTime > line.startTime ? line.endTime : line.startTime + 3.2,
      rawText: line.text,
      speaker: line.speaker,
    });
    if (!built) return line;
    return {
      ...built,
      ...(line.romanized ? { romanized: line.romanized } : {}),
      ...(line.backgroundRomanized ? { backgroundRomanized: line.backgroundRomanized } : {}),
    };
  });

  return changed ? { ...lyric, lines: nextLines } : lyric;
}

export function detectLyricFormat(fileName: string, content: string): LyricFormat {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'ttml' || ext === 'xml') return 'ttml';
  if (ext === 'yrc') return 'yrc';
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  if (ext === 'lrc') return 'lrc';
  if (ext === 'srt') return 'srt';
  if (ext === 'txt') return 'txt';

  const trimmed = content.trim();
  if (trimmed.startsWith('<?xml') || trimmed.includes('<tt')) return 'ttml';
  if (/^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(trimmed)) return 'yrc';
  if (/\d{2}:\d{2}:\d{2},\d{3}\s+-->/.test(trimmed)) return 'srt';
  if (/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(trimmed)) return 'lrc';
  if (
    /^(?:lines|lyrics)\s*:\s*$/m.test(trimmed) &&
    /^\s*-\s+/m.test(trimmed)
  ) {
    return 'yaml';
  }
  return 'txt';
}

export function parseLyricsFile(
  rawText: string,
  fileName: string,
  trackId: string,
  trackDuration = 180
): LyricRecord {
  if (rawText.length > MAX_LYRIC_BYTES) {
    throw new Error('Lyric file exceeds the 2 MB size limit.');
  }

  const format = detectLyricFormat(fileName, rawText);
  let lines: LyricLine[] = [];
  let syncMode: LyricSyncMode = 'plain';
  let metadata: LyricRecord['metadata'];
  let offsetMs = 0;

  if (format === 'ttml') {
    const res = parseTtml(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
    metadata = res.metadata;
  } else if (format === 'yrc') {
    const res = parseYrc(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
  } else if (format === 'yaml') {
    const res = parseYaml(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
    metadata = res.metadata;
    if (res.offsetMs !== undefined) offsetMs = res.offsetMs;
  } else if (format === 'lrc') {
    const res = parseLrc(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
    metadata = res.metadata;
  } else if (format === 'srt') {
    const res = parseSrt(rawText);
    lines = res.lines;
    syncMode = res.syncMode;
  } else {
    const res = parsePlainTxt(rawText);
    lines = res.lines;
    syncMode = res.syncMode;
  }

  return applyOfflineRomanization({
    trackId,
    format,
    syncMode,
    offsetMs,
    fileName,
    rawSize: new Blob([rawText]).size,
    updatedAt: Date.now(),
    lines,
    metadata,
  });
}

/**
 * Matches an imported lyric file to the best local track using song ID,
 * embedded metadata ([ti:], [ar:], <ttm:title>), or normalized filename.
 */
export function matchLyricToTrack(
  fileName: string,
  parsedMetadata: LyricRecord['metadata'] | undefined,
  tracks: TrackRecord[]
): TrackRecord | null {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const fileNorm = norm(fileName);
  const metaTitle = parsedMetadata?.title ? norm(parsedMetadata.title) : '';
  const metaArtist = parsedMetadata?.artist ? norm(parsedMetadata.artist) : '';

  let bestTrack: TrackRecord | null = null;
  let bestScore = 0;

  for (const track of tracks) {
    let score = 0;
    const tId = track.id.toLowerCase();
    const tTitle = norm(track.title);
    const tArtist = norm(track.artist);
    const tFile = norm(track.fileName);

    if (fileName.toLowerCase().includes(tId)) score += 100;
    if (fileNorm === tFile) score += 80;
    if (metaTitle && metaTitle === tTitle) score += 65;
    if (metaArtist && metaArtist === tArtist) score += 30;
    if (tTitle && fileNorm.includes(tTitle)) score += 45;
    if (tArtist && fileNorm.includes(tArtist)) score += 20;

    if (score > bestScore) {
      bestScore = score;
      bestTrack = track;
    }
  }

  return bestScore >= 40 ? bestTrack : null;
}
