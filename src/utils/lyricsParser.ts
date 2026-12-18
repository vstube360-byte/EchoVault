import {
  LyricFormat,
  LyricLine,
  LyricRecord,
  LyricSyncMode,
  LyricWord,
  TrackRecord,
} from '../types/music';
import { applyOfflineRomanization } from './romanize';

const MAX_LYRIC_BYTES = 2 * 1024 * 1024; // 2 MB hard safety cap

function sanitizeText(raw: string): string {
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
function sanitizeXmlSource(rawXml: string): string {
  if (rawXml.length > MAX_LYRIC_BYTES) {
    throw new Error('Lyric file exceeds the 2 MB safety limit.');
  }
  return rawXml
    .replace(/<!DOCTYPE[\s\S]*?(?:\]>|>)/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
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

function stripControlCharsPreserveSpaces(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

const CJK_KANA_HANGUL_RE =
  /[\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF]/;
const SMALL_KANA_OR_CLOSING_PUNCT_RE =
  /^[ぁぃぅぇぉゃゅょゎっァィゥェォャュョヮッヵヶー.,!?;:'"’”)\]~。、，！？「」『』）】]$/;
const STRUCTURAL_PAREN_RE =
  /^(?:verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|interlude|instrumental|solo|ad-?lib|x?\d+x?|repeat(?:\s+\d+x)?)$/i;

interface RawSyllableToken {
  text: string;
  joinWithNext: boolean;
}

function splitChunkIntoSyllableTokens(chunk: string): RawSyllableToken[] {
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

function splitTextIntoWordSyllableTokens(rawText: string): RawSyllableToken[] {
  const clean = sanitizeText(rawText);
  if (!clean) return [];
  const spaceChunks = clean.split(' ').filter(Boolean);
  const result: RawSyllableToken[] = [];

  for (const chunk of spaceChunks) {
    result.push(...splitChunkIntoSyllableTokens(chunk));
  }
  return result;
}

function computeTokenWeight(text: string): number {
  const coreLen = text.replace(/[^\p{L}\p{N}]/gu, '').length;
  const punctPause = /[,.!?;:。、，！？]$/.test(text) ? 0.45 : 0;
  return Math.max(0.7, coreLen * 0.65 + 0.85) + punctPause;
}

function distributeWordTimestamps(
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

function subdivideMultiWordTokens(tokens: LyricWord[], isBackground = false): LyricWord[] {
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

function normalizePhraseWordTimings(words: LyricWord[]): LyricWord[] {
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

function joinWordsToDisplayText(words: LyricWord[]): string {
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

function extractParentheticalBgFromPlainText(rawText: string): {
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

function extractParentheticalBgFromWords(rawWords: LyricWord[]): {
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

function buildLineWithSynthesizedBgAndWords(params: {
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

function isTtmlBgElement(el: Element): boolean {
  const roleAttr =
    el.getAttribute('ttm:role') ||
    el.getAttributeNS('http://www.w3.org/ns/ttml#metadata', 'role') ||
    el.getAttribute('role') ||
    '';
  return roleAttr.toLowerCase().split(/\s+/).includes('x-bg');
}

function isTtmlTranslOrRomanElement(el: Element): boolean {
  const roleAttr =
    el.getAttribute('ttm:role') ||
    el.getAttributeNS('http://www.w3.org/ns/ttml#metadata', 'role') ||
    el.getAttribute('role') ||
    '';
  const tokens = roleAttr.toLowerCase().split(/\s+/);
  return tokens.includes('x-translation') || tokens.includes('x-roman');
}

function getTimedSpanBounds(span: Element): { startTime: number; endTime: number } | null {
  const wBegin = parseTimeExpression(span.getAttribute('begin'));
  let wEnd = parseTimeExpression(span.getAttribute('end'));
  const wDur = parseTimeExpression(span.getAttribute('dur'));
  if (wBegin === null) return null;
  if (wEnd === null && wDur !== null) wEnd = wBegin + wDur;
  return {
    startTime: wBegin,
    endTime: wEnd !== null && wEnd > wBegin ? wEnd : wBegin + 0.45,
  };
}

function collectTtmlLeafTokens(
  node: Node,
  inBackground: boolean,
  mainOut: LyricWord[],
  bgOut: LyricWord[]
): void {
  const children = Array.from(node.childNodes);

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.nodeType !== 1) continue; // Element nodes only
    const el = child as Element;
    if (el.localName.toLowerCase() !== 'span') continue;
    if (isTtmlTranslOrRomanElement(el)) continue;

    const childInBg = inBackground || isTtmlBgElement(el);
    const hasChildSpans = Array.from(el.children).some(
      (c) => c.localName.toLowerCase() === 'span'
    );

    if (hasChildSpans) {
      collectTtmlLeafTokens(el, childInBg, mainOut, bgOut);
      continue;
    }

    const bounds = getTimedSpanBounds(el);
    const rawSpanText = stripControlCharsPreserveSpaces(el.textContent || '');
    const cleanText = sanitizeText(rawSpanText);
    if (!cleanText || !bounds) continue;

    // Determine whether this span connects without whitespace to the next sibling span
    const hasTrailingSpace = /\s$/.test(rawSpanText);
    const nextNode = children[i + 1];
    const nextNodeIsSpaceText =
      nextNode?.nodeType === 3 && /^\s+$/.test(nextNode.textContent || '');
    const nextSpanSibling = children.slice(i + 1).find((n) => n.nodeType === 1) as
      | Element
      | undefined;
    const nextSpanStartsWithSpace =
      nextSpanSibling && /^\s/.test(nextSpanSibling.textContent || '');
    const hasWhitespaceAfter =
      hasTrailingSpace || nextNodeIsSpaceText || Boolean(nextSpanStartsWithSpace) || !nextSpanSibling;

    const target = childInBg ? bgOut : mainOut;
    target.push({
      text: cleanText,
      startTime: bounds.startTime,
      endTime: bounds.endTime,
      ...(!hasWhitespaceAfter ? { joinWithNext: true } : {}),
      ...(childInBg ? { isBackground: true } : {}),
    });
  }
}

function parseTtml(rawText: string, trackDuration: number): {
  lines: LyricLine[];
  syncMode: LyricSyncMode;
  metadata?: LyricRecord['metadata'];
} {
  const safeXml = sanitizeXmlSource(rawText);
  const parser = new DOMParser();
  const doc = parser.parseFromString(safeXml, 'application/xml');

  const parserError = doc.getElementsByTagName('parsererror');
  if (parserError.length > 0) {
    throw new Error('Malformed XML/TTML lyric document.');
  }

  // Remove any unsafe non-lyric nodes defensively before traversing
  const blockedTags = ['script', 'style', 'iframe', 'object', 'embed', 'foreignObject'];
  for (const tag of blockedTags) {
    const nodes = Array.from(doc.getElementsByTagName(tag));
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
    }
  }

  const metadata: LyricRecord['metadata'] = {};
  const titleEl = doc.getElementsByTagNameNS('*', 'title')[0] ?? doc.getElementsByTagName('title')[0];
  if (titleEl?.textContent) metadata.title = sanitizeText(titleEl.textContent);
  const agentEl = doc.getElementsByTagNameNS('*', 'agent')[0];
  if (agentEl?.textContent) metadata.artist = sanitizeText(agentEl.textContent);

  const pElements = Array.from(doc.getElementsByTagNameNS('*', 'p'));
  const fallbackPElements = pElements.length > 0 ? pElements : Array.from(doc.getElementsByTagName('p'));

  const lines: LyricLine[] = [];
  let hasWordSync = false;

  fallbackPElements.forEach((pEl, idx) => {
    const pBegin = parseTimeExpression(pEl.getAttribute('begin'));
    let pEnd = parseTimeExpression(pEl.getAttribute('end'));
    const pDur = parseTimeExpression(pEl.getAttribute('dur'));
    if (pBegin !== null && pEnd === null && pDur !== null) {
      pEnd = pBegin + pDur;
    }

    const speaker =
      pEl.getAttribute('ttm:agent') ||
      pEl.getAttributeNS('http://www.w3.org/ns/ttml#metadata', 'agent') ||
      undefined;

    const rawMainWords: LyricWord[] = [];
    const rawBgWords: LyricWord[] = [];
    collectTtmlLeafTokens(pEl, isTtmlBgElement(pEl), rawMainWords, rawBgWords);

    if (rawMainWords.length > 0 || rawBgWords.length > 0) {
      hasWordSync = true;
      let mainWords = subdivideMultiWordTokens(rawMainWords, false);
      let bgWords = subdivideMultiWordTokens(rawBgWords, true);

      // If TTML used parentheticals instead of ttm:role="x-bg", separate them too
      let isWholeLineBg = false;
      if (bgWords.length === 0 && mainWords.length > 0) {
        const extracted = extractParentheticalBgFromWords(mainWords);
        mainWords = extracted.mainWords;
        bgWords = extracted.bgWords;
        isWholeLineBg = Boolean(extracted.isWholeLineBg);
      } else if (bgWords.length > 0) {
        // Strip outer wrapper parens inside explicit x-bg spans (Apple Music wraps x-bg text in "(...)")
        const bgJoined = joinWordsToDisplayText(bgWords);
        if (/^(?:\([^()]+\)|（[^（）]+）)$/.test(bgJoined)) {
          bgWords = bgWords
            .map((w, wi) => {
              let t = w.text;
              if (wi === 0) t = t.replace(/^[(\（]+/, '');
              if (wi === bgWords.length - 1) t = t.replace(/[)\）]+$/, '');
              return { ...w, text: sanitizeText(t) };
            })
            .filter((w) => Boolean(w.text));
        }
      }

      if (mainWords.length === 0 && bgWords.length > 0) {
        mainWords = bgWords;
        bgWords = [];
        isWholeLineBg = true;
      }

      mainWords = normalizePhraseWordTimings(mainWords);
      bgWords = normalizePhraseWordTimings(bgWords);

      const allStarts = [
        ...(pBegin !== null ? [pBegin] : []),
        ...mainWords.map((w) => w.startTime),
        ...bgWords.map((w) => w.startTime),
      ];
      const allEnds = [
        ...(pEnd !== null ? [pEnd] : []),
        ...mainWords.map((w) => w.endTime),
        ...bgWords.map((w) => w.endTime),
      ];

      const startTime = allStarts.length > 0 ? Math.min(...allStarts) : idx * 3;
      const endTime = allEnds.length > 0 ? Math.max(...allEnds) : startTime + 3.5;

      const mainText = joinWordsToDisplayText(mainWords);
      const bgText = joinWordsToDisplayText(bgWords);

      if (mainText) {
        lines.push({
          id: `ttml_${idx}`,
          startTime,
          endTime: Math.max(endTime, startTime + 0.3),
          text: mainText,
          words: mainWords,
          ...(speaker ? { speaker } : {}),
          ...(bgText
            ? {
                backgroundText: bgText,
                backgroundWords: bgWords,
                backgroundStartTime: bgWords[0].startTime,
                backgroundEndTime: bgWords[bgWords.length - 1].endTime,
              }
            : {}),
          ...(isWholeLineBg ? { isBackgroundOnly: true } : {}),
        });
      }
    } else {
      const fullText = sanitizeText(pEl.textContent || '');
      if (fullText) {
        const startTime = pBegin ?? idx * 3;
        const endTime = pEnd ?? startTime + 3.5;
        const built = buildLineWithSynthesizedBgAndWords({
          id: `ttml_${idx}`,
          startTime,
          endTime,
          rawText: fullText,
          speaker,
        });
        if (built) lines.push(built);
      }
    }
  });

  lines.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].endTime <= lines[i].startTime) {
      lines[i].endTime =
        i < lines.length - 1
          ? Math.max(lines[i].startTime + 0.35, lines[i + 1].startTime)
          : Math.max(trackDuration, lines[i].startTime + 4);
    }
  }

  return {
    lines,
    syncMode: hasWordSync ? 'word' : lines.length > 0 ? 'line' : 'plain',
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

function parseLrc(rawText: string, trackDuration: number): {
  lines: LyricLine[];
  syncMode: LyricSyncMode;
  metadata?: LyricRecord['metadata'];
} {
  const metadata: LyricRecord['metadata'] = {};
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const parsedLines: LyricLine[] = [];
  let hasWordSync = false;

  const lineTagRegex = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const wordTagRegex = /<(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Metadata tags [ti:...], [ar:...], [al:...]
    const metaMatch = trimmed.match(/^\[(ti|ar|al):([^\]]+)\]$/i);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = sanitizeText(metaMatch[2]);
      if (key === 'ti') metadata.title = val;
      else if (key === 'ar') metadata.artist = val;
      else if (key === 'al') metadata.album = val;
      continue;
    }

    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    lineTagRegex.lastIndex = 0;
    while ((match = lineTagRegex.exec(trimmed)) !== null) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const fracRaw = match[3] || '0';
      const frac =
        fracRaw.length === 2
          ? parseInt(fracRaw, 10) / 100
          : parseInt(fracRaw.padEnd(3, '0'), 10) / 1000;
      timestamps.push(mins * 60 + secs + frac);
    }

    if (timestamps.length === 0) continue;
    const body = trimmed.replace(lineTagRegex, '').trim();
    if (!body) continue;

    // Check for Enhanced LRC word tags <mm:ss.xx>
    wordTagRegex.lastIndex = 0;
    const wordTokens: Array<{ time: number; index: number; len: number }> = [];
    let wMatch: RegExpExecArray | null;
    while ((wMatch = wordTagRegex.exec(body)) !== null) {
      const mins = parseInt(wMatch[1], 10);
      const secs = parseInt(wMatch[2], 10);
      const fracRaw = wMatch[3] || '0';
      const frac =
        fracRaw.length === 2
          ? parseInt(fracRaw, 10) / 100
          : parseInt(fracRaw.padEnd(3, '0'), 10) / 1000;
      wordTokens.push({
        time: mins * 60 + secs + frac,
        index: wMatch.index,
        len: wMatch[0].length,
      });
    }

    for (const ts of timestamps) {
      if (wordTokens.length > 0) {
        hasWordSync = true;
        const rawWords: LyricWord[] = [];
        for (let i = 0; i < wordTokens.length; i++) {
          const startIdx = wordTokens[i].index + wordTokens[i].len;
          const endIdx = i < wordTokens.length - 1 ? wordTokens[i + 1].index : body.length;
          const rawSlice = stripControlCharsPreserveSpaces(body.slice(startIdx, endIdx));
          const hasTrailingSpace = /\s$/.test(rawSlice);
          const wordStr = sanitizeText(rawSlice);
          if (wordStr) {
            const wStart = wordTokens[i].time;
            const wEnd =
              i < wordTokens.length - 1 ? wordTokens[i + 1].time : wStart + 0.75;
            rawWords.push({
              text: wordStr,
              startTime: wStart,
              endTime: Math.max(wEnd, wStart + 0.05),
              ...(!hasTrailingSpace && i < wordTokens.length - 1 ? { joinWithNext: true } : {}),
            });
          }
        }
        const subdivided = subdivideMultiWordTokens(rawWords, false);
        const extracted = extractParentheticalBgFromWords(subdivided);
        const mainWords = normalizePhraseWordTimings(extracted.mainWords);
        const bgWords = normalizePhraseWordTimings(extracted.bgWords);

        const allEnds = [
          ...mainWords.map((w) => w.endTime),
          ...bgWords.map((w) => w.endTime),
        ];
        const computedEnd = allEnds.length > 0 ? Math.max(...allEnds) : ts + 3;

        parsedLines.push({
          id: `lrc_${parsedLines.length}`,
          startTime: ts,
          endTime: Math.max(ts + 0.25, computedEnd),
          text: joinWordsToDisplayText(mainWords),
          words: mainWords,
          ...(bgWords.length > 0
            ? {
                backgroundText: joinWordsToDisplayText(bgWords),
                backgroundWords: bgWords,
                backgroundStartTime: bgWords[0].startTime,
                backgroundEndTime: bgWords[bgWords.length - 1].endTime,
              }
            : {}),
          ...(extracted.isWholeLineBg ? { isBackgroundOnly: true } : {}),
        });
      } else {
        parsedLines.push({
          id: `lrc_${parsedLines.length}`,
          startTime: ts,
          endTime: ts + 3.5,
          text: sanitizeText(body),
        });
      }
    }
  }

  parsedLines.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < parsedLines.length; i++) {
    const nextStart =
      i < parsedLines.length - 1
        ? parsedLines[i + 1].startTime
        : Math.max(trackDuration, parsedLines[i].startTime + 4);

    if (!parsedLines[i].words || parsedLines[i].words!.length === 0) {
      const lineEnd = Math.max(parsedLines[i].startTime + 0.4, nextStart);
      const built = buildLineWithSynthesizedBgAndWords({
        id: parsedLines[i].id,
        startTime: parsedLines[i].startTime,
        endTime: lineEnd,
        rawText: parsedLines[i].text,
      });
      if (built) {
        parsedLines[i] = built;
      } else {
        parsedLines[i].endTime = lineEnd;
      }
    } else {
      const words = parsedLines[i].words!;
      const lastW = words[words.length - 1];
      lastW.endTime = Math.max(lastW.startTime + 0.35, Math.min(nextStart, lastW.startTime + 1.8));
      const bgWords = parsedLines[i].backgroundWords;
      const lastBgEnd =
        bgWords && bgWords.length > 0 ? bgWords[bgWords.length - 1].endTime : 0;
      parsedLines[i].endTime = Math.max(lastW.endTime, lastBgEnd, nextStart);
    }
  }

  return {
    lines: parsedLines,
    syncMode: hasWordSync ? 'word' : parsedLines.length > 0 ? 'line' : 'plain',
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

function parseYrc(rawText: string, trackDuration: number): {
  lines: LyricLine[];
  syncMode: LyricSyncMode;
} {
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const parsedLines: LyricLine[] = [];
  let hasWordSync = false;

  const lineHeaderRegex = /^\[(\d+),(\d+)\](.*)$/;
  const wordTokenRegex = /\((\d+),(\d+),\d+\)([^(]*)/g;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('{')) continue;

    const lineMatch = lineHeaderRegex.exec(trimmed);
    if (!lineMatch) continue;

    const lineStartMs = parseInt(lineMatch[1], 10);
    const lineDurMs = parseInt(lineMatch[2], 10);
    const body = lineMatch[3] || '';
    if (!Number.isFinite(lineStartMs) || !body.trim()) continue;

    const lineStartSec = lineStartMs / 1000;
    const lineEndSec =
      Number.isFinite(lineDurMs) && lineDurMs > 0
        ? (lineStartMs + lineDurMs) / 1000
        : lineStartSec + 3.5;

    wordTokenRegex.lastIndex = 0;
    const rawTokens: LyricWord[] = [];
    const rawTextParts: string[] = [];
    let tokenMatch: RegExpExecArray | null;

    while ((tokenMatch = wordTokenRegex.exec(body)) !== null) {
      const wStartMs = parseInt(tokenMatch[1], 10);
      const wDurMs = parseInt(tokenMatch[2], 10);
      const rawToken = stripControlCharsPreserveSpaces(tokenMatch[3] || '');
      rawTextParts.push(rawToken);

      const hasTrailingSpace = /\s$/.test(rawToken);
      const tokenText = rawToken.replace(/\s+/g, ' ').trim();
      const wStartSec = Number.isFinite(wStartMs) ? wStartMs / 1000 : lineStartSec;
      const wEndSec =
        Number.isFinite(wDurMs) && wDurMs > 0 ? (wStartMs + wDurMs) / 1000 : wStartSec + 0.35;

      if (!tokenText) {
        // Explicit whitespace-only YRC token cleanly breaks syllable joining on the preceding token
        if (rawTokens.length > 0) {
          delete rawTokens[rawTokens.length - 1].joinWithNext;
        }
        continue;
      }

      // Check if next token starts with whitespace later, or record based on trailing space right now
      rawTokens.push({
        text: tokenText,
        startTime: wStartSec,
        endTime: Math.max(wEndSec, wStartSec + 0.05),
        ...(!hasTrailingSpace ? { joinWithNext: true } : {}),
      });
    }

    if (rawTokens.length > 0) {
      // Final token shouldn't dangle joinWithNext, and any token followed by whitespace in rawToken already cleared it.
      delete rawTokens[rawTokens.length - 1].joinWithNext;
      // Also clear joinWithNext when rawText had leading spaces on the next token (handled while scanning? check below!)
      // Re-scan whitespace boundaries from rawTextParts cleanly:
      let nonEmptyIdx = 0;
      for (let i = 0; i < rawTextParts.length; i++) {
        const part = rawTextParts[i];
        const partTrim = part.replace(/\s+/g, ' ').trim();
        if (!partTrim) continue;
        const nextPart = rawTextParts[i + 1];
        const nextHasLeadingSpace = Boolean(nextPart && /^\s/.test(nextPart));
        if (nextHasLeadingSpace && rawTokens[nonEmptyIdx]) {
          delete rawTokens[nonEmptyIdx].joinWithNext;
        }
        nonEmptyIdx++;
      }
    }

    const joinedRawText = sanitizeText(rawTextParts.join(''));
    const fallbackText = sanitizeText(body);
    const finalText = joinedRawText || fallbackText;
    if (!finalText) continue;
    if (/^(作词|作曲|编曲|制作人)\s*[:：]/.test(finalText) && lineStartSec < 8) continue;

    if (rawTokens.length > 0) {
      hasWordSync = true;
      const subdivided = subdivideMultiWordTokens(rawTokens, false);
      const extracted = extractParentheticalBgFromWords(subdivided);
      const mainWords = normalizePhraseWordTimings(extracted.mainWords);
      const bgWords = normalizePhraseWordTimings(extracted.bgWords);

      const allEnds = [
        lineEndSec,
        ...mainWords.map((w) => w.endTime),
        ...bgWords.map((w) => w.endTime),
      ];

      parsedLines.push({
        id: `yrc_${parsedLines.length}`,
        startTime: lineStartSec,
        endTime: Math.max(...allEnds, lineStartSec + 0.2),
        text: joinWordsToDisplayText(mainWords) || finalText,
        words: mainWords,
        ...(bgWords.length > 0
          ? {
              backgroundText: joinWordsToDisplayText(bgWords),
              backgroundWords: bgWords,
              backgroundStartTime: bgWords[0].startTime,
              backgroundEndTime: bgWords[bgWords.length - 1].endTime,
            }
          : {}),
        ...(extracted.isWholeLineBg ? { isBackgroundOnly: true } : {}),
      });
    } else {
      const built = buildLineWithSynthesizedBgAndWords({
        id: `yrc_${parsedLines.length}`,
        startTime: lineStartSec,
        endTime: Math.max(lineEndSec, lineStartSec + 0.4),
        rawText: finalText,
      });
      if (built) parsedLines.push(built);
    }
  }

  parsedLines.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < parsedLines.length; i++) {
    const nextStart =
      i < parsedLines.length - 1
        ? parsedLines[i + 1].startTime
        : Math.max(trackDuration, parsedLines[i].startTime + 4);

    if (!parsedLines[i].words || parsedLines[i].words!.length === 0) {
      if (parsedLines[i].endTime <= parsedLines[i].startTime) {
        parsedLines[i].endTime = Math.max(parsedLines[i].startTime + 0.4, nextStart);
      }
    } else {
      const words = parsedLines[i].words!;
      const bgWords = parsedLines[i].backgroundWords;
      const lastW = words[words.length - 1];
      const lastBgEnd =
        bgWords && bgWords.length > 0 ? bgWords[bgWords.length - 1].endTime : 0;
      parsedLines[i].endTime = Math.max(parsedLines[i].endTime, lastW.endTime, lastBgEnd);
      if (parsedLines[i].endTime > nextStart && nextStart > parsedLines[i].startTime) {
        parsedLines[i].endTime = Math.max(lastW.endTime, lastBgEnd, nextStart);
      }
    }
  }

  return {
    lines: parsedLines,
    syncMode: hasWordSync ? 'word' : parsedLines.length > 0 ? 'line' : 'plain',
  };
}

function parseSrt(rawText: string): { lines: LyricLine[]; syncMode: LyricSyncMode } {
  const blocks = rawText
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/);

  const lines: LyricLine[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const rows = blocks[i].split('\n').map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) continue;

    const timingIdx = rows.findIndex((r) => r.includes('-->'));
    if (timingIdx === -1) continue;

    const [startRaw, endRaw] = rows[timingIdx].split('-->').map((s) => s.trim().split(' ')[0]);
    const startTime = parseTimeExpression(startRaw);
    const endTime = parseTimeExpression(endRaw);
    if (startTime === null) continue;

    const text = sanitizeText(
      rows
        .slice(timingIdx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '') // Strip inline SRT HTML tags safely
    );
    if (!text) continue;

    const built = buildLineWithSynthesizedBgAndWords({
      id: `srt_${lines.length}`,
      startTime,
      endTime: endTime !== null && endTime > startTime ? endTime : startTime + 3.5,
      rawText: text,
    });
    if (built) lines.push(built);
  }

  lines.sort((a, b) => a.startTime - b.startTime);
  return {
    lines,
    syncMode: lines.length > 0 ? 'line' : 'plain',
  };
}

function parsePlainTxt(rawText: string): { lines: LyricLine[]; syncMode: LyricSyncMode } {
  const rows = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => sanitizeText(line))
    .filter(Boolean);

  const lines: LyricLine[] = rows.map((raw, idx) => {
    const built = buildLineWithSynthesizedBgAndWords({
      id: `txt_${idx}`,
      startTime: -1,
      endTime: -1,
      rawText: raw,
    });
    return (
      built ?? {
        id: `txt_${idx}`,
        startTime: -1,
        endTime: -1,
        text: raw,
      }
    );
  });

  return { lines, syncMode: 'plain' };
}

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
      // Check if already structured cleanly with single tokens & separated bg (if any)
      const hasMultiWord = line.words.some((w) => /\s/.test(w.text.trim()) || CJK_KANA_HANGUL_RE.test(w.text) && Array.from(w.text).length > 2);
      const hasUnextractedParen =
        !line.backgroundText &&
        !line.isBackgroundOnly &&
        /[(\（].*[)\）]/.test(line.text);

      if (!hasMultiWord && !hasUnextractedParen && (!line.backgroundText || (line.backgroundWords && line.backgroundWords.length > 0))) {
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
  if (ext === 'lrc') return 'lrc';
  if (ext === 'srt') return 'srt';
  if (ext === 'txt') return 'txt';

  const trimmed = content.trim();
  if (trimmed.startsWith('<?xml') || trimmed.includes('<tt')) return 'ttml';
  if (/^\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(trimmed)) return 'yrc';
  if (/\d{2}:\d{2}:\d{2},\d{3}\s+-->/.test(trimmed)) return 'srt';
  if (/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(trimmed)) return 'lrc';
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

  if (format === 'ttml') {
    const res = parseTtml(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
    metadata = res.metadata;
  } else if (format === 'yrc') {
    const res = parseYrc(rawText, trackDuration);
    lines = res.lines;
    syncMode = res.syncMode;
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
    offsetMs: 0,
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

export function formatLrcTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${cs
    .toString()
    .padStart(2, '0')}`;
}

export function exportLyricsToLrc(lyric: LyricRecord, track?: TrackRecord): string {
  const header: string[] = [];
  if (track?.title) header.push(`[ti:${track.title}]`);
  if (track?.artist) header.push(`[ar:${track.artist}]`);
  if (track?.album) header.push(`[al:${track.album}]`);

  const offsetSec = lyric.offsetMs / 1000;
  const joinExportWords = (words: LyricWord[]) => {
    let out = '';
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      out += `<${formatLrcTimestamp(Math.max(0, w.startTime + offsetSec))}>${w.text}`;
      if (!w.joinWithNext && i < words.length - 1) out += ' ';
    }
    return out;
  };

  const body = lyric.lines.map((line) => {
    const bgPlain = line.backgroundText ? ` (${line.backgroundText})` : '';
    const mainPlain = line.isBackgroundOnly ? `(${line.text})` : `${line.text}${bgPlain}`;
    if (line.startTime < 0) return mainPlain;

    const shiftedStart = Math.max(0, line.startTime + offsetSec);
    if (lyric.syncMode === 'word' && line.words && line.words.length > 0) {
      const mainWordStr = joinExportWords(line.words);
      if (line.isBackgroundOnly) {
        return `[${formatLrcTimestamp(shiftedStart)}](${mainWordStr})`;
      }
      const bgWordStr =
        line.backgroundWords && line.backgroundWords.length > 0
          ? ` (${joinExportWords(line.backgroundWords)})`
          : bgPlain;
      return `[${formatLrcTimestamp(shiftedStart)}]${mainWordStr}${bgWordStr}`;
    }
    return `[${formatLrcTimestamp(shiftedStart)}]${mainPlain}`;
  });

  return [...header, ...body].join('\n');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatClockTime(sec: number, separator: '.' | ','): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.floor((clamped - Math.floor(clamped)) * 1000);
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')}${separator}${ms.toString().padStart(3, '0')}`;
}

export function exportLyricsToTtml(lyric: LyricRecord, track?: TrackRecord): string {
  const offsetSec = lyric.offsetMs / 1000;
  const titleTag = track?.title
    ? `      <ttm:title>${escapeXml(track.title)}</ttm:title>\n`
    : '';
  const artistTag = track?.artist
    ? `      <ttm:agent>${escapeXml(track.artist)}</ttm:agent>\n`
    : '';

  const renderWordSpans = (words: LyricWord[], indent: string) =>
    words
      .map((w, idx) => {
        const ws = Math.max(0, w.startTime + offsetSec);
        const we = Math.max(ws + 0.06, w.endTime + offsetSec);
        const sep = !w.joinWithNext && idx < words.length - 1 ? ' ' : '';
        return `${indent}<span begin="${formatClockTime(ws, '.')}" end="${formatClockTime(we, '.')}">${escapeXml(w.text)}</span>${sep}`;
      })
      .join('\n');

  const pRows = lyric.lines.map((line, idx) => {
    const start = line.startTime >= 0 ? Math.max(0, line.startTime + offsetSec) : idx * 3;
    const end =
      line.endTime > line.startTime
        ? Math.max(start + 0.3, line.endTime + offsetSec)
        : start + 3;

    const agentAttr = line.speaker ? ` ttm:agent="${escapeXml(line.speaker)}"` : '';
    const hasWordMain = line.words && line.words.length > 0;
    const hasBg = Boolean(line.backgroundText || (line.backgroundWords && line.backgroundWords.length > 0));

    if (hasWordMain || hasBg) {
      const innerParts: string[] = [];
      if (hasWordMain && line.words) {
        const spans = renderWordSpans(line.words, '        ');
        innerParts.push(
          line.isBackgroundOnly ? `        <span ttm:role="x-bg">\n${spans}\n        </span>` : spans
        );
      } else {
        innerParts.push(`        ${escapeXml(line.text)}`);
      }

      if (hasBg && !line.isBackgroundOnly) {
        if (line.backgroundWords && line.backgroundWords.length > 0) {
          const bgStart = Math.max(0, line.backgroundWords[0].startTime + offsetSec);
          const bgEnd = Math.max(
            bgStart + 0.2,
            line.backgroundWords[line.backgroundWords.length - 1].endTime + offsetSec
          );
          innerParts.push(
            `        <span ttm:role="x-bg" begin="${formatClockTime(bgStart, '.')}" end="${formatClockTime(bgEnd, '.')}">\n${renderWordSpans(line.backgroundWords, '          ')}\n        </span>`
          );
        } else if (line.backgroundText) {
          const bgS = Math.max(0, (line.backgroundStartTime ?? start) + offsetSec);
          const bgE = Math.max(bgS + 0.3, (line.backgroundEndTime ?? end) + offsetSec);
          innerParts.push(
            `        <span ttm:role="x-bg" begin="${formatClockTime(bgS, '.')}" end="${formatClockTime(bgE, '.')}">${escapeXml(line.backgroundText)}</span>`
          );
        }
      }

      return `      <p begin="${formatClockTime(start, '.')}" end="${formatClockTime(end, '.')}"${agentAttr}>\n${innerParts.join('\n')}\n      </p>`;
    }

    return `      <p begin="${formatClockTime(start, '.')}" end="${formatClockTime(end, '.')}"${agentAttr}>${escapeXml(line.text)}</p>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xml:lang="en">
  <head>
    <metadata>
${titleTag}${artistTag}    </metadata>
  </head>
  <body>
    <div>
${pRows.join('\n')}
    </div>
  </body>
</tt>`;
}

export function exportLyricsToSrt(lyric: LyricRecord): string {
  const offsetSec = lyric.offsetMs / 1000;
  return lyric.lines
    .map((line, idx) => {
      const start = line.startTime >= 0 ? Math.max(0, line.startTime + offsetSec) : idx * 3;
      const end =
        line.endTime > line.startTime
          ? Math.max(start + 0.3, line.endTime + offsetSec)
          : start + 3;
      const fullText = line.backgroundText ? `${line.text} (${line.backgroundText})` : line.text;
      return `${idx + 1}\n${formatClockTime(start, ',')} --> ${formatClockTime(end, ',')}\n${fullText}`;
    })
    .join('\n\n');
}

export function exportLyricsToTxt(lyric: LyricRecord): string {
  return lyric.lines
    .map((l) => (l.backgroundText ? `${l.text} (${l.backgroundText})` : l.text))
    .join('\n');
}

export type LyricDownloadFormat = 'lrc' | 'ttml' | 'srt' | 'txt';

export function downloadLyricsFile(
  lyric: LyricRecord,
  track: TrackRecord | undefined,
  format: LyricDownloadFormat
): void {
  const baseName = (track?.title || lyric.fileName.replace(/\.[^/.]+$/, '') || 'lyrics').replace(
    /[^a-z0-9 _-]+/gi,
    '_'
  );

  let content = '';
  let mime = 'text/plain;charset=utf-8';
  if (format === 'ttml') {
    content = exportLyricsToTtml(lyric, track);
    mime = 'application/ttml+xml;charset=utf-8';
  } else if (format === 'srt') {
    content = exportLyricsToSrt(lyric);
  } else if (format === 'txt') {
    content = exportLyricsToTxt(lyric);
  } else {
    content = exportLyricsToLrc(lyric, track);
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}.${format}`;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => a.remove(), 4000);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

