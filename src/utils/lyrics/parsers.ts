import { LyricLine, LyricRecord, LyricSyncMode, LyricWord } from '../../types/music';
import {
  buildLineWithSynthesizedBgAndWords,
  extractParentheticalBgFromWords,
} from './backgroundVocals';
import {
  joinWordsToDisplayText,
  normalizePhraseWordTimings,
  parseTimeExpression,
  sanitizeText,
  sanitizeXmlSource,
  stripControlCharsPreserveSpaces,
  subdivideMultiWordTokens,
} from './textAndTiming';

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

export function parseTtml(rawText: string, trackDuration: number): {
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

export function parseLrc(rawText: string, trackDuration: number): {
  lines: LyricLine[];
  syncMode: LyricSyncMode;
  metadata?: LyricRecord['metadata'];
} {
  const metadata: LyricRecord['metadata'] = {};
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const parsedLines: LyricLine[] = [];
  const explicitEndByLine = new Set<string>();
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

        // Preserve leading text before the first <mm:ss.xx> tag using the line's [mm:ss.xx] timestamp
        const leadSlice = stripControlCharsPreserveSpaces(body.slice(0, wordTokens[0].index));
        const leadText = sanitizeText(leadSlice);
        if (leadText) {
          const leadHasTrailingSpace = /\s$/.test(leadSlice);
          rawWords.push({
            text: leadText,
            startTime: ts,
            endTime: Math.max(wordTokens[0].time, ts + 0.05),
            ...(!leadHasTrailingSpace ? { joinWithNext: true } : {}),
          });
        }

        let explicitClosingEnd: number | undefined;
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
          } else if (i === wordTokens.length - 1 && rawWords.length > 0) {
            // Trailing empty closing tag e.g. <00:13.20> closes the final word accurately
            explicitClosingEnd = wordTokens[i].time;
            delete rawWords[rawWords.length - 1].joinWithNext;
          }
        }
        const subdivided = subdivideMultiWordTokens(rawWords, false);
        const extracted = extractParentheticalBgFromWords(subdivided);
        const mainWords = normalizePhraseWordTimings(extracted.mainWords);
        const bgWords = normalizePhraseWordTimings(extracted.bgWords);

        if (explicitClosingEnd !== undefined && mainWords.length > 0) {
          const lastWord = mainWords[mainWords.length - 1];
          lastWord.endTime = Math.max(lastWord.startTime + 0.05, explicitClosingEnd);
        }

        const allEnds = [
          ...mainWords.map((w) => w.endTime),
          ...bgWords.map((w) => w.endTime),
        ];
        const computedEnd = allEnds.length > 0 ? Math.max(...allEnds) : ts + 3;
        const lineId = `lrc_${parsedLines.length}`;
        if (explicitClosingEnd !== undefined) {
          explicitEndByLine.add(lineId);
        }

        parsedLines.push({
          id: lineId,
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
    let nextDistinctStart = Math.max(trackDuration, parsedLines[i].startTime + 4);
    for (let j = i + 1; j < parsedLines.length; j++) {
      if (parsedLines[j].startTime > parsedLines[i].startTime + 0.001) {
        nextDistinctStart = parsedLines[j].startTime;
        break;
      }
    }

    if (!parsedLines[i].words || parsedLines[i].words!.length === 0) {
      const lineEnd = Math.max(parsedLines[i].startTime + 0.4, nextDistinctStart);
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
      const hasExplicitEnd = explicitEndByLine.has(parsedLines[i].id);
      if (!hasExplicitEnd) {
        lastW.endTime = Math.max(
          lastW.startTime + 0.35,
          Math.min(nextDistinctStart, lastW.startTime + 1.8)
        );
      }
      const bgWords = parsedLines[i].backgroundWords;
      const lastBgEnd =
        bgWords && bgWords.length > 0 ? bgWords[bgWords.length - 1].endTime : 0;
      parsedLines[i].endTime = hasExplicitEnd
        ? Math.max(lastW.endTime, lastBgEnd)
        : Math.max(lastW.endTime, lastBgEnd, nextDistinctStart);
    }
  }

  return {
    lines: parsedLines,
    syncMode: hasWordSync ? 'word' : parsedLines.length > 0 ? 'line' : 'plain',
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

export function parseYrc(rawText: string, trackDuration: number): {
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

      rawTokens.push({
        text: tokenText,
        startTime: wStartSec,
        endTime: Math.max(wEndSec, wStartSec + 0.05),
        ...(!hasTrailingSpace ? { joinWithNext: true } : {}),
      });
    }

    if (rawTokens.length > 0) {
      delete rawTokens[rawTokens.length - 1].joinWithNext;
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
    }
  }

  return {
    lines: parsedLines,
    syncMode: hasWordSync ? 'word' : parsedLines.length > 0 ? 'line' : 'plain',
  };
}

export function parseSrt(rawText: string): { lines: LyricLine[]; syncMode: LyricSyncMode } {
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

export function parsePlainTxt(rawText: string): { lines: LyricLine[]; syncMode: LyricSyncMode } {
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
