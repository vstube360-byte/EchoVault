import { LyricLine, LyricWord } from '../../types/music';
import {
  distributeWordTimestamps,
  joinWordsToDisplayText,
  normalizePhraseWordTimings,
  sanitizeText,
  splitTextIntoWordSyllableTokens,
  STRUCTURAL_PAREN_RE,
} from './textAndTiming';

export function extractParentheticalBgFromPlainText(rawText: string): {
  mainText: string;
  bgText?: string;
  bgPosition?: 'start' | 'end' | 'middle';
  isWholeLineBg?: boolean;
} {
  const clean = sanitizeText(rawText);
  if (!clean) return { mainText: '' };

  // Entire line wrapped in parentheses -> background-only ad-lib line
  const fullParenMatch =
    clean.match(/^\(([^()]+)\)$/) || clean.match(/^（([^（）]+)）$/);
  if (fullParenMatch) {
    const inner = sanitizeText(fullParenMatch[1]);
    if (inner && /\p{L}/u.test(inner) && !STRUCTURAL_PAREN_RE.test(inner)) {
      return {
        mainText: inner,
        isWholeLineBg: true,
      };
    }
  }

  const parenRegex = /\(([^()]+)\)|（([^（）]+)）/g;
  const bgParts: string[] = [];
  let firstMatchIdx = -1;
  let lastMatchEnd = -1;

  const strippedMain = clean.replace(parenRegex, (full, g1?: string, g2?: string, offset?: number) => {
    const inner = sanitizeText((g1 ?? g2 ?? '').trim());
    if (!inner || !/\p{L}/u.test(inner) || STRUCTURAL_PAREN_RE.test(inner)) {
      return full;
    }
    bgParts.push(inner);
    if (firstMatchIdx === -1 && typeof offset === 'number') {
      firstMatchIdx = offset;
    }
    if (typeof offset === 'number') {
      lastMatchEnd = offset + full.length;
    }
    return ' ';
  });

  if (bgParts.length === 0) {
    return { mainText: clean };
  }

  const mainText = sanitizeText(strippedMain);
  if (!mainText || !/[\p{L}\p{N}]/u.test(mainText)) {
    return {
      mainText: sanitizeText(bgParts.join(' · ')),
      isWholeLineBg: true,
    };
  }

  const bgPosition: 'start' | 'end' | 'middle' =
    firstMatchIdx <= 1 ? 'start' : lastMatchEnd >= clean.length - 1 ? 'end' : 'middle';

  return {
    mainText,
    bgText: sanitizeText(bgParts.join(' · ')),
    bgPosition,
  };
}

export function extractParentheticalBgFromWords(rawWords: LyricWord[]): {
  mainWords: LyricWord[];
  bgWords: LyricWord[];
  isWholeLineBg?: boolean;
} {
  if (rawWords.length === 0) {
    return { mainWords: [], bgWords: [] };
  }

  // First check if every token together is one balanced outer (...) phrase
  const joined = joinWordsToDisplayText(rawWords);
  if (/^(?:\([^()]+\)|（[^（）]+）)$/.test(joined)) {
    const innerJoined = sanitizeText(joined.slice(1, -1));
    if (innerJoined && /\p{L}/u.test(innerJoined) && !STRUCTURAL_PAREN_RE.test(innerJoined)) {
      const strippedTokens: LyricWord[] = [];
      for (let i = 0; i < rawWords.length; i++) {
        let t = rawWords[i].text;
        if (i === 0) t = t.replace(/^[(\（]+/, '');
        if (i === rawWords.length - 1) t = t.replace(/[)\）]+$/, '');
        t = sanitizeText(t);
        if (t) {
          strippedTokens.push({ ...rawWords[i], text: t, isBackground: true });
        }
      }
      if (strippedTokens.length > 0) {
        return { mainWords: strippedTokens, bgWords: [], isWholeLineBg: true };
      }
    }
  }

  const mainWords: LyricWord[] = [];
  const bgWords: LyricWord[] = [];
  let inParen = false;
  let currentGroup: LyricWord[] = [];

  const flushCurrentGroup = () => {
    if (currentGroup.length === 0) return;
    const innerText = joinWordsToDisplayText(currentGroup).replace(/^[(\（]+|[)\）]+$/g, '').trim();
    const isRealBg = Boolean(innerText && /\p{L}/u.test(innerText) && !STRUCTURAL_PAREN_RE.test(innerText));
    if (isRealBg) {
      for (const tok of currentGroup) {
        const cleaned = sanitizeText(tok.text.replace(/[(\（)\）]/g, ''));
        if (cleaned) {
          bgWords.push({ ...tok, text: cleaned, isBackground: true });
        }
      }
    } else {
      mainWords.push(...currentGroup);
    }
    currentGroup = [];
  };

  for (const w of rawWords) {
    const t = w.text;
    const hasOpen = /[(\（]/.test(t);
    const hasClose = /[)\）]/.test(t);

    if (!inParen && hasOpen && hasClose) {
      // Single-token parenthetical e.g. "(yeah)" or "hello(ooh)"
      const singleMatch = t.match(/^(.*?)[(\（]([^()（）]+)[)\）](.*)$/);
      if (singleMatch) {
        const before = sanitizeText(singleMatch[1]);
        const inside = sanitizeText(singleMatch[2]);
        const after = sanitizeText(singleMatch[3]);
        if (inside && /\p{L}/u.test(inside) && !STRUCTURAL_PAREN_RE.test(inside)) {
          const outer = sanitizeText(`${before} ${after}`);
          if (outer) {
            mainWords.push({ ...w, text: outer, isBackground: false });
          }
          bgWords.push({ ...w, text: inside, joinWithNext: false, isBackground: true });
          continue;
        }
      }
      mainWords.push(w);
      continue;
    }

    if (!inParen && hasOpen) {
      inParen = true;
      const openIdx = t.search(/[(\（]/);
      const before = sanitizeText(t.slice(0, openIdx));
      const inside = sanitizeText(t.slice(openIdx + 1));
      if (before) {
        mainWords.push({ ...w, text: before, joinWithNext: false, isBackground: false });
      }
      if (inside) {
        currentGroup.push({ ...w, text: inside, isBackground: true });
      }
      continue;
    }

    if (inParen) {
      if (hasClose) {
        const closeIdx = t.search(/[)\）]/);
        const inside = sanitizeText(t.slice(0, closeIdx));
        const after = sanitizeText(t.slice(closeIdx + 1));
        if (inside) {
          currentGroup.push({ ...w, text: inside, joinWithNext: false, isBackground: true });
        }
        flushCurrentGroup();
        inParen = false;
        if (after) {
          mainWords.push({ ...w, text: after, isBackground: false });
        }
      } else {
        currentGroup.push({ ...w, isBackground: true });
      }
      continue;
    }

    mainWords.push(w);
  }

  if (currentGroup.length > 0) {
    // Unclosed parenthesis — keep safely in main words
    mainWords.push(...currentGroup.map((w) => ({ ...w, isBackground: false })));
  }

  if (mainWords.length === 0 && bgWords.length > 0) {
    return {
      mainWords: bgWords,
      bgWords: [],
      isWholeLineBg: true,
    };
  }

  return { mainWords, bgWords };
}

export function buildLineWithSynthesizedBgAndWords(params: {
  id: string;
  startTime: number;
  endTime: number;
  rawText: string;
  speaker?: string;
}): LyricLine | null {
  const { id, startTime, endTime, rawText, speaker } = params;
  const split = extractParentheticalBgFromPlainText(rawText);
  if (!split.mainText) return null;

  if (startTime < 0) {
    return {
      id,
      startTime: -1,
      endTime: -1,
      text: split.mainText,
      ...(speaker ? { speaker } : {}),
      ...(split.bgText ? { backgroundText: split.bgText } : {}),
      ...(split.isWholeLineBg ? { isBackgroundOnly: true } : {}),
    };
  }

  const safeStart = Math.max(0, startTime);
  const safeEnd = Math.max(safeStart + 0.35, endTime);
  const totalDur = safeEnd - safeStart;
  const mainTokens = splitTextIntoWordSyllableTokens(split.mainText);

  if (!split.bgText) {
    const words = normalizePhraseWordTimings(
      distributeWordTimestamps(mainTokens, safeStart, safeEnd, Boolean(split.isWholeLineBg))
    );
    return {
      id,
      startTime: safeStart,
      endTime: safeEnd,
      text: split.mainText,
      words,
      ...(speaker ? { speaker } : {}),
      ...(split.isWholeLineBg ? { isBackgroundOnly: true } : {}),
    };
  }

  const bgTokens = splitTextIntoWordSyllableTokens(split.bgText);
  const mainWeight = Math.max(1, mainTokens.length);
  const bgWeight = Math.max(1, bgTokens.length);
  const totalUnits = mainWeight + bgWeight;

  // Give main vocal and background vocal distinct, naturally overlapping or alternating windows
  let mainStart = safeStart;
  let mainEnd = safeEnd;
  let bgStart = safeStart;
  let bgEnd = safeEnd;

  if (split.bgPosition === 'start') {
    const splitFrac = Math.min(0.45, Math.max(0.22, bgWeight / totalUnits));
    bgStart = safeStart;
    bgEnd = safeStart + totalDur * splitFrac;
    mainStart = Math.max(safeStart, bgEnd - Math.min(0.18, totalDur * 0.05));
    mainEnd = safeEnd;
  } else {
    const splitFrac = Math.min(0.78, Math.max(0.52, mainWeight / totalUnits));
    mainStart = safeStart;
    mainEnd = safeStart + totalDur * splitFrac;
    bgStart = Math.max(safeStart, mainEnd - Math.min(0.22, totalDur * 0.06));
    bgEnd = safeEnd;
  }

  const words = normalizePhraseWordTimings(
    distributeWordTimestamps(mainTokens, mainStart, mainEnd, false)
  );
  const backgroundWords = normalizePhraseWordTimings(
    distributeWordTimestamps(bgTokens, bgStart, bgEnd, true)
  );

  return {
    id,
    startTime: safeStart,
    endTime: safeEnd,
    text: split.mainText,
    words,
    backgroundText: split.bgText,
    backgroundWords,
    backgroundStartTime: bgStart,
    backgroundEndTime: bgEnd,
    ...(speaker ? { speaker } : {}),
  };
}
