import YAML from 'yaml';
import { LyricRecord, LyricWord, TrackRecord } from '../../types/music';
import { escapeXml, formatClockTime, formatLrcTimestamp } from './textAndTiming';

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

function roundTime(sec: number): number {
  return Math.round(Math.max(0, sec) * 1000) / 1000;
}

export function exportLyricsToYaml(lyric: LyricRecord, track?: TrackRecord): string {
  const offsetSec = lyric.offsetMs / 1000;
  const meta: Record<string, string> = {};
  const title = track?.title || lyric.metadata?.title;
  const artist = track?.artist || lyric.metadata?.artist;
  const album = track?.album || lyric.metadata?.album;
  if (title) meta.title = title;
  if (artist) meta.artist = artist;
  if (album) meta.album = album;

  const serializeWords = (words: LyricWord[]) =>
    words.map((w) => ({
      text: w.text,
      start: roundTime(w.startTime + offsetSec),
      end: roundTime(Math.max(w.startTime + 0.04, w.endTime) + offsetSec),
      ...(w.joinWithNext ? { joinWithNext: true } : {}),
      ...(w.isBackground ? { isBackground: true } : {}),
    }));

  const lines = lyric.lines.map((line) => {
    if (lyric.syncMode === 'plain' || line.startTime < 0) {
      if (line.backgroundText || line.isBackgroundOnly || line.speaker || line.romanized) {
        return {
          text: line.text,
          ...(line.backgroundText ? { backgroundText: line.backgroundText } : {}),
          ...(line.isBackgroundOnly ? { isBackgroundOnly: true } : {}),
          ...(line.speaker ? { speaker: line.speaker } : {}),
          ...(line.romanized ? { romanized: line.romanized } : {}),
        };
      }
      return line.text;
    }

    const start = roundTime(line.startTime + offsetSec);
    const end = roundTime(
      line.endTime > line.startTime ? line.endTime + offsetSec : start + 3
    );

    const out: Record<string, unknown> = {
      start,
      end,
      text: line.text,
    };
    if (line.speaker) out.speaker = line.speaker;
    if (line.isBackgroundOnly) out.isBackgroundOnly = true;
    if (lyric.syncMode === 'word' && line.words && line.words.length > 0) {
      out.words = serializeWords(line.words);
    }
    if (line.backgroundText) out.backgroundText = line.backgroundText;
    if (lyric.syncMode === 'word' && line.backgroundWords && line.backgroundWords.length > 0) {
      out.backgroundWords = serializeWords(line.backgroundWords);
    }
    if (line.romanized) out.romanized = line.romanized;
    if (line.backgroundRomanized) out.backgroundRomanized = line.backgroundRomanized;
    return out;
  });

  const payload: Record<string, unknown> = {};
  if (Object.keys(meta).length > 0) payload.metadata = meta;
  payload.syncMode = lyric.syncMode;
  payload.lines = lines;

  return YAML.stringify(payload, { lineWidth: 0 });
}

export type LyricDownloadFormat = 'lrc' | 'ttml' | 'yaml' | 'srt' | 'txt';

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
  } else if (format === 'yaml') {
    content = exportLyricsToYaml(lyric, track);
    mime = 'application/yaml;charset=utf-8';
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
