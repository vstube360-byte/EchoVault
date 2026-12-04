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

    const spanEls = Array.from(pEl.getElementsByTagNameNS('*', 'span'));
    const words: LyricWord[] = [];

    for (const span of spanEls) {
      const wBegin = parseTimeExpression(span.getAttribute('begin'));
      let wEnd = parseTimeExpression(span.getAttribute('end'));
      const wDur = parseTimeExpression(span.getAttribute('dur'));
      if (wBegin !== null && wEnd === null && wDur !== null) {
        wEnd = wBegin + wDur;
      }
      const wText = sanitizeText(span.textContent || '');
      if (wText && wBegin !== null) {
        words.push({
          text: wText,
          startTime: wBegin,
          endTime: wEnd ?? wBegin + 0.45,
        });
      }
    }

    if (words.length > 0) {
      hasWordSync = true;
      // Fix missing/overlapping word end times cleanly
      for (let i = 0; i < words.length; i++) {
        if (i < words.length - 1 && words[i].endTime < words[i].startTime) {
          words[i].endTime = words[i + 1].startTime;
        }
      }
      const startTime = pBegin ?? words[0].startTime;
      const endTime = pEnd ?? words[words.length - 1].endTime;
      lines.push({
        id: `ttml_${idx}`,
        startTime,
        endTime: Math.max(endTime, startTime + 0.3),
        text: words.map((w) => w.text).join(' '),
        words,
      });
    } else {
      const fullText = sanitizeText(pEl.textContent || '');
      if (fullText) {
        const startTime = pBegin ?? idx * 3;
        lines.push({
          id: `ttml_${idx}`,
          startTime,
          endTime: pEnd ?? startTime + 3.5,
          text: fullText,
        });
      }
    }
  });

  lines.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].endTime <= lines[i].startTime) {
      lines[i].endTime = i < lines.length - 1 ? lines[i + 1].startTime : Math.max(trackDuration, lines[i].startTime + 4);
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
        const words: LyricWord[] = [];
        for (let i = 0; i < wordTokens.length; i++) {
          const startIdx = wordTokens[i].index + wordTokens[i].len;
          const endIdx = i < wordTokens.length - 1 ? wordTokens[i + 1].index : body.length;
          const wordStr = sanitizeText(body.slice(startIdx, endIdx));
          if (wordStr) {
            words.push({
              text: wordStr,
              startTime: wordTokens[i].time,
              endTime: i < wordTokens.length - 1 ? wordTokens[i + 1].time : wordTokens[i].time + 0.75,
            });
          }
        }
        parsedLines.push({
          id: `lrc_${parsedLines.length}`,
          startTime: ts,
          endTime: words.length > 0 ? words[words.length - 1].endTime : ts + 3,
          text: words.map((w) => w.text).join(' '),
          words,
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
    const nextStart = i < parsedLines.length - 1 ? parsedLines[i + 1].startTime : Math.max(trackDuration, parsedLines[i].startTime + 4);
    if (!parsedLines[i].words) {
      parsedLines[i].endTime = Math.max(parsedLines[i].startTime + 0.4, nextStart);
    } else if (parsedLines[i].words && parsedLines[i].words!.length > 0) {
      const lastW = parsedLines[i].words![parsedLines[i].words!.length - 1];
      lastW.endTime = Math.max(lastW.startTime + 0.35, Math.min(nextStart, lastW.startTime + 1.8));
      parsedLines[i].endTime = Math.max(lastW.endTime, nextStart);
    }
  }

  return {
    lines: parsedLines,
    syncMode: hasWordSync ? 'word' : parsedLines.length > 0 ? 'line' : 'plain',
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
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

    lines.push({
      id: `srt_${lines.length}`,
      startTime,
      endTime: endTime !== null && endTime > startTime ? endTime : startTime + 3.5,
      text,
    });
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

  const lines: LyricLine[] = rows.map((text, idx) => ({
    id: `txt_${idx}`,
    startTime: -1,
    endTime: -1,
    text,
  }));

  return { lines, syncMode: 'plain' };
}

export function detectLyricFormat(fileName: string, content: string): LyricFormat {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'ttml' || ext === 'xml') return 'ttml';
  if (ext === 'lrc') return 'lrc';
  if (ext === 'srt') return 'srt';
  if (ext === 'txt') return 'txt';

  const trimmed = content.trim();
  if (trimmed.startsWith('<?xml') || trimmed.includes('<tt')) return 'ttml';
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

  const body = lyric.lines.map((line) => {
    if (line.startTime < 0) return line.text;
    const shiftedStart = Math.max(0, line.startTime + lyric.offsetMs / 1000);
    if (line.words && line.words.length > 0) {
      const wordStr = line.words
        .map((w) => `<${formatLrcTimestamp(Math.max(0, w.startTime + lyric.offsetMs / 1000))}>${w.text}`)
        .join(' ');
      return `[${formatLrcTimestamp(shiftedStart)}]${wordStr}`;
    }
    return `[${formatLrcTimestamp(shiftedStart)}]${line.text}`;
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
    ? `      <ttm:title xmlns:ttm="http://www.w3.org/ns/ttml#metadata">${escapeXml(track.title)}</ttm:title>\n`
    : '';
  const artistTag = track?.artist
    ? `      <ttm:agent xmlns:ttm="http://www.w3.org/ns/ttml#metadata">${escapeXml(track.artist)}</ttm:agent>\n`
    : '';

  const pRows = lyric.lines.map((line, idx) => {
    const start = line.startTime >= 0 ? Math.max(0, line.startTime + offsetSec) : idx * 3;
    const end =
      line.endTime > line.startTime
        ? Math.max(start + 0.3, line.endTime + offsetSec)
        : start + 3;

    if (line.words && line.words.length > 0) {
      const spans = line.words
        .map((w) => {
          const ws = Math.max(0, w.startTime + offsetSec);
          const we = Math.max(ws + 0.06, w.endTime + offsetSec);
          return `        <span begin="${formatClockTime(ws, '.')}" end="${formatClockTime(we, '.')}">${escapeXml(w.text)}</span>`;
        })
        .join('\n');
      return `      <p begin="${formatClockTime(start, '.')}" end="${formatClockTime(end, '.')}">\n${spans}\n      </p>`;
    }
    return `      <p begin="${formatClockTime(start, '.')}" end="${formatClockTime(end, '.')}">${escapeXml(line.text)}</p>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xml:lang="en">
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
      return `${idx + 1}\n${formatClockTime(start, ',')} --> ${formatClockTime(end, ',')}\n${line.text}`;
    })
    .join('\n\n');
}

export function exportLyricsToTxt(lyric: LyricRecord): string {
  return lyric.lines.map((l) => l.text).join('\n');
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
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

