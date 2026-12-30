// Port of https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/tools.ts
// Converts lyrics between Spicy Lyrics formats (Syllable, Line, Static) and EchoVault LyricRecord.

import type { LyricLine, LyricRecord, LyricWord } from '../../../types/music';

export interface SyllableItem {
  Text: string;
  StartTime: number;
  EndTime: number;
  IsPartOfWord?: boolean;
}

export interface SyllableVocalGroup {
  Syllables: SyllableItem[];
  StartTime?: number;
  EndTime?: number;
  OppositeAligned?: boolean;
}

export interface SyllableVocalContent {
  Type: 'Vocal';
  Lead?: SyllableVocalGroup;
  Background?: SyllableVocalGroup[];
}

export interface SyllableLyrics {
  Type: 'Syllable';
  Content: SyllableVocalContent[];
  SongWriters?: string[];
  uri?: string;
  source?: string;
}

export interface LineVocalContent {
  Type: 'Vocal';
  OppositeAligned?: boolean;
  Text: string;
  StartTime?: number;
  EndTime?: number;
}

export interface LineLyrics {
  Type: 'Line';
  Content: LineVocalContent[];
  SongWriters?: string[];
  uri?: string;
  source?: string;
}

export interface StaticLine {
  Text: string;
}

export interface StaticLyrics {
  Type: 'Static';
  SongWriters?: string[];
  uri?: string;
  Lines: StaticLine[];
  source?: string;
}

export type AnyLyrics = SyllableLyrics | LineLyrics | StaticLyrics | Record<string, unknown>;

function HasLyricsText(text: string | undefined): boolean {
  return Boolean(text && text.trim().length > 0);
}

function RemoveEmptyLyricsLines<T extends { Text?: string }>(lines: T[]): T[] {
  return lines.filter((line) => HasLyricsText(line.Text));
}

function joinSyllables(syllables: SyllableItem[]): string {
  let lineText = '';
  for (let i = 0; i < syllables.length; i++) {
    const syllable = syllables[i];
    lineText += syllable.Text;
    if (i < syllables.length - 1 && !syllable.IsPartOfWord) {
      lineText += ' ';
    }
  }
  return lineText.trim();
}

export function determineFormat(lyrics: unknown): 'Syllable' | 'Line' | 'Static' | 'Unknown' {
  if (!lyrics || typeof lyrics !== 'object') return 'Unknown';
  const obj = lyrics as Record<string, any>;
  if (obj.Type === 'Syllable') return 'Syllable';
  if (obj.Type === 'Line') return 'Line';
  if (obj.Type === 'Static') return 'Static';
  if (obj.Content && obj.Content[0]?.Type === 'Vocal' && obj.Content[0]?.Lead?.Syllables) {
    return 'Syllable';
  }
  if (obj.Content && obj.Content[0]?.Type === 'Vocal' && obj.Content[0]?.Text) {
    return 'Line';
  }
  if (Array.isArray(obj.Lines)) {
    return 'Static';
  }
  return 'Unknown';
}

function convertSyllableToStatic(syllableLyrics: SyllableLyrics): StaticLine[] {
  const lines: StaticLine[] = [];
  if (Array.isArray(syllableLyrics.Content)) {
    syllableLyrics.Content.forEach((content) => {
      if (content.Type === 'Vocal') {
        if (content.Lead?.Syllables) {
          const lineText = joinSyllables(content.Lead.Syllables);
          if (lineText) lines.push({ Text: lineText });
        }
        if (Array.isArray(content.Background)) {
          content.Background.forEach((bgVocal) => {
            if (bgVocal.Syllables) {
              const bgText = joinSyllables(bgVocal.Syllables);
              if (bgText && lines.length > 0) {
                lines[lines.length - 1].Text += ` (${bgText})`;
              }
            }
          });
        }
      }
    });
  }
  return lines;
}

function convertSyllableToLine(syllableLyrics: SyllableLyrics): LineVocalContent[] {
  const content: LineVocalContent[] = [];
  if (Array.isArray(syllableLyrics.Content)) {
    syllableLyrics.Content.forEach((syllableContent) => {
      if (syllableContent.Type === 'Vocal') {
        if (syllableContent.Lead?.Syllables) {
          const lineText = joinSyllables(syllableContent.Lead.Syllables);
          if (lineText) {
            content.push({
              Type: 'Vocal',
              OppositeAligned: syllableContent.Lead.OppositeAligned ?? false,
              Text: lineText,
              StartTime: syllableContent.Lead.StartTime,
              EndTime: syllableContent.Lead.EndTime,
            });
          }
        }
        if (Array.isArray(syllableContent.Background)) {
          syllableContent.Background.forEach((bgVocal) => {
            if (bgVocal.Syllables) {
              const bgText = joinSyllables(bgVocal.Syllables);
              if (bgText && content.length > 0) {
                content[content.length - 1].Text += ` (${bgText})`;
              }
            }
          });
        }
      }
    });
  }
  return content;
}

function convertLineToStatic(lineLyrics: LineLyrics): StaticLine[] {
  const lines: StaticLine[] = [];
  if (Array.isArray(lineLyrics.Content)) {
    lineLyrics.Content.forEach((content) => {
      if (content.Type === 'Vocal' && HasLyricsText(content.Text)) {
        lines.push({ Text: content.Text });
      }
    });
  }
  return lines;
}

export function convertToStaticLyrics(lyrics: AnyLyrics): StaticLyrics {
  const input = JSON.parse(JSON.stringify(lyrics));
  const format = determineFormat(input);
  const staticLyrics: StaticLyrics = {
    Type: 'Static',
    ...(input.SongWriters ? { SongWriters: input.SongWriters } : {}),
    Lines: [],
    uri: input.uri ?? '',
  };

  switch (format) {
    case 'Syllable':
      staticLyrics.Lines = convertSyllableToStatic(input as SyllableLyrics);
      break;
    case 'Line':
      staticLyrics.Lines = convertLineToStatic(input as LineLyrics);
      break;
    case 'Static':
      staticLyrics.Lines = RemoveEmptyLyricsLines((input as StaticLyrics).Lines);
      break;
    default:
      throw new Error('Unsupported lyrics format');
  }
  return staticLyrics;
}

export function convertToLineLyrics(lyrics: AnyLyrics): LineLyrics {
  const input = JSON.parse(JSON.stringify(lyrics));
  const format = determineFormat(input);
  if (format === 'Static') {
    throw new Error('Cannot convert Static lyrics to Line lyrics format');
  }

  const lineLyrics: LineLyrics = {
    ...(input as Record<string, unknown>),
    Type: 'Line',
    Content: [],
    uri: input.uri ?? '',
  };

  switch (format) {
    case 'Syllable':
      lineLyrics.Content = convertSyllableToLine(input as SyllableLyrics);
      break;
    case 'Line':
      lineLyrics.Content = RemoveEmptyLyricsLines(input.Content);
      break;
    default:
      throw new Error('Unsupported lyrics format');
  }
  return lineLyrics;
}

export function processStaticLyricsToClassicFormat(sourceLyrics: StaticLyrics) {
  return {
    content: Array.isArray(sourceLyrics.Lines)
      ? sourceLyrics.Lines.map((line) => ({ text: line.Text }))
      : [],
    type: sourceLyrics.Type ?? '',
    uri: sourceLyrics.uri ?? '',
    source: sourceLyrics.source ?? '',
    songwriters: Array.isArray(sourceLyrics.SongWriters) ? sourceLyrics.SongWriters : [],
  };
}

// --- EchoVault <-> Spicy Lyrics adapters ---

export function echoVaultLyricToSpicy(lyric: LyricRecord): SyllableLyrics | LineLyrics | StaticLyrics {
  if (lyric.syncMode === 'word') {
    return {
      Type: 'Syllable',
      uri: lyric.trackId,
      source: lyric.source,
      Content: lyric.lines.map((line) => {
        const words: SyllableItem[] = (line.words ?? []).map((w) => ({
          Text: w.text,
          StartTime: w.startTime,
          EndTime: w.endTime,
          IsPartOfWord: Boolean(w.joinWithNext),
        }));
        const bgGroups: SyllableVocalGroup[] | undefined =
          line.backgroundWords && line.backgroundWords.length > 0
            ? [
                {
                  StartTime: line.backgroundStartTime ?? line.backgroundWords[0].startTime,
                  EndTime:
                    line.backgroundEndTime ??
                    line.backgroundWords[line.backgroundWords.length - 1].endTime,
                  Syllables: line.backgroundWords.map((w) => ({
                    Text: w.text,
                    StartTime: w.startTime,
                    EndTime: w.endTime,
                    IsPartOfWord: Boolean(w.joinWithNext),
                  })),
                },
              ]
            : undefined;

        return {
          Type: 'Vocal',
          Lead: {
            StartTime: line.startTime,
            EndTime: line.endTime,
            OppositeAligned: Boolean(line.speaker && /^v2|b|2|right$/i.test(line.speaker)),
            Syllables: words,
          },
          ...(bgGroups ? { Background: bgGroups } : {}),
        };
      }),
    };
  }

  if (lyric.syncMode === 'line') {
    return {
      Type: 'Line',
      uri: lyric.trackId,
      source: lyric.source,
      Content: lyric.lines.map((line) => ({
        Type: 'Vocal',
        StartTime: line.startTime,
        EndTime: line.endTime,
        OppositeAligned: Boolean(line.speaker && /^v2|b|2|right$/i.test(line.speaker)),
        Text: line.text,
      })),
    };
  }

  return {
    Type: 'Static',
    uri: lyric.trackId,
    source: lyric.source,
    Lines: lyric.lines.map((line) => ({ Text: line.text })),
  };
}

export function spicyLyricsToEchoVault(
  spicy: SyllableLyrics | LineLyrics | StaticLyrics,
  trackId: string,
  meta?: { fileName?: string; source?: string }
): LyricRecord {
  const format = determineFormat(spicy);

  if (format === 'Syllable') {
    const s = spicy as SyllableLyrics;
    const lines: LyricLine[] = s.Content.filter((c) => c.Type === 'Vocal' && c.Lead).map(
      (item, idx) => {
        const lead = item.Lead!;
        const words: LyricWord[] = (lead.Syllables ?? []).map((sy) => ({
          text: sy.Text,
          startTime: sy.StartTime,
          endTime: sy.EndTime,
          ...(sy.IsPartOfWord ? { joinWithNext: true } : {}),
        }));
        const bgFirst = item.Background?.[0];
        const bgWords: LyricWord[] | undefined = bgFirst?.Syllables?.map((sy) => ({
          text: sy.Text,
          startTime: sy.StartTime,
          endTime: sy.EndTime,
          isBackground: true,
          ...(sy.IsPartOfWord ? { joinWithNext: true } : {}),
        }));
        return {
          id: `sl_${trackId}_${idx}`,
          startTime: lead.StartTime ?? words[0]?.startTime ?? 0,
          endTime: lead.EndTime ?? words[words.length - 1]?.endTime ?? 0,
          text: joinSyllables(lead.Syllables ?? []),
          words,
          ...(lead.OppositeAligned ? { speaker: 'v2' } : {}),
          ...(bgFirst && bgWords && bgWords.length > 0
            ? {
                backgroundText: joinSyllables(bgFirst.Syllables),
                backgroundWords: bgWords,
                backgroundStartTime: bgFirst.StartTime ?? bgWords[0].startTime,
                backgroundEndTime: bgFirst.EndTime ?? bgWords[bgWords.length - 1].endTime,
              }
            : {}),
        };
      }
    );
    return {
      trackId,
      format: 'synced',
      syncMode: 'word',
      offsetMs: 0,
      fileName: meta?.fileName ?? `${trackId}.ttml`,
      rawSize: JSON.stringify(s).length,
      updatedAt: Date.now(),
      source: meta?.source ?? s.source,
      lines,
    };
  }

  if (format === 'Line') {
    const l = spicy as LineLyrics;
    const lines: LyricLine[] = l.Content.filter((c) => c.Type === 'Vocal' && HasLyricsText(c.Text)).map(
      (item, idx) => ({
        id: `sl_${trackId}_${idx}`,
        startTime: item.StartTime ?? 0,
        endTime: item.EndTime ?? (item.StartTime ?? 0) + 3,
        text: item.Text,
        ...(item.OppositeAligned ? { speaker: 'v2' } : {}),
      })
    );
    return {
      trackId,
      format: 'lrc',
      syncMode: 'line',
      offsetMs: 0,
      fileName: meta?.fileName ?? `${trackId}.lrc`,
      rawSize: JSON.stringify(l).length,
      updatedAt: Date.now(),
      source: meta?.source ?? l.source,
      lines,
    };
  }

  const st = spicy as StaticLyrics;
  return {
    trackId,
    format: 'txt',
    syncMode: 'plain',
    offsetMs: 0,
    fileName: meta?.fileName ?? `${trackId}.txt`,
    rawSize: JSON.stringify(st).length,
    updatedAt: Date.now(),
    source: meta?.source ?? st.source,
    lines: (st.Lines ?? []).map((line, idx) => ({
      id: `sl_${trackId}_${idx}`,
      startTime: -1,
      endTime: -1,
      text: line.Text,
    })),
  };
}
