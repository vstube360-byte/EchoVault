// Adapted from https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/lyrics.ts
// Main lyrics controller connecting DOM-backed LyricsObject with EchoVault playback & Animator.

import type { Spring } from './Spring';
import type { LyricRecord } from '../../../types/music';

export const ScrollingIntervalTime = Infinity;

export const SimpleLyricsMode_LetterEffectsStrengthConfig = {
  LongerThan: 1500,
  Longer: {
    Glow: 0.4,
    YOffset: 0.45,
    Scale: 1.103,
  },
  Shorter: {
    Glow: 0.285,
    YOffset: 0.1,
    Scale: 1.09,
  },
};

export interface SyllableAnimatorStore {
  Scale: Spring;
  YOffset: Spring;
  Glow: Spring;
  Opacity?: Spring;
}

export interface LetterAnimatorStore {
  Scale: Spring;
  YOffset: Spring;
  Glow: Spring;
}

export interface LineAnimatorStore {
  Glow: Spring;
}

export interface SplitLetterItem {
  HTMLElement: HTMLElement;
  StartTime: number; // ms
  EndTime: number; // ms
  TotalTime?: number; // ms
  Emphasis?: boolean;
  BGLetter?: boolean;
  AnimatorStore?: LetterAnimatorStore;
}

export interface FlameGroup {
  Letters: SplitLetterItem[];
  StartTime: number; // ms
  EndTime: number; // ms
}

export interface SyllableLead {
  HTMLElement: HTMLElement;
  StartTime: number; // ms
  EndTime: number; // ms
  TotalTime: number; // ms
  LetterGroup?: boolean;
  Letters?: SplitLetterItem[];
  BGWord?: boolean;
  Dot?: boolean;
  Paced?: boolean;
  AnimatorStore?: SyllableAnimatorStore;
  WordLetters?: number;
  FlameGroup?: FlameGroup;
  FlameOffset?: number;
}

export type LyricLineStatus = 'NotSung' | 'Active' | 'Sung';

export interface LyricsSyllable {
  HTMLElement: HTMLElement;
  StartTime: number; // ms
  EndTime: number; // ms
  TotalTime?: number; // ms
  Status?: LyricLineStatus;
  Syllables?: {
    Lead: SyllableLead[];
  };
  DotLine?: boolean;
  BGLine?: boolean;
  OppositeAligned?: boolean;
  RomWords?: SyllableLead[];
  BGRomWords?: SyllableLead[];
  AnimatorStore?: LineAnimatorStore;
  AnimatedState?: LyricLineStatus;
  SungAt?: number; // ms
  LeadEndTime?: number; // ms
  Settling?: boolean;
}

export interface LyricsLine {
  HTMLElement: HTMLElement;
  StartTime: number; // ms
  EndTime: number; // ms
  TotalTime?: number; // ms
  Status?: LyricLineStatus;
  DotLine?: boolean;
  BGLine?: boolean;
  OppositeAligned?: boolean;
  RomEl?: HTMLElement;
  BGRomEl?: HTMLElement;
  Syllables?: {
    Lead: SyllableLead[];
  };
  AnimatorStore?: LineAnimatorStore;
  LeadEndTime?: number; // ms
  AnimatedState?: LyricLineStatus;
}

export interface LyricsStatic {
  HTMLElement: HTMLElement;
}

export type LyricsType = 'Syllable' | 'Line' | 'Static';

export const LyricsObject = {
  Types: {
    Syllable: {
      Lines: [] as LyricsSyllable[],
    },
    Line: {
      Lines: [] as LyricsLine[],
    },
    Static: {
      Lines: [] as LyricsStatic[],
    },
  },
};

export let CurrentLyricsType: LyricsType | 'None' = 'None';
export let CurrentLineLyricsObject = -1;
export let LINE_SYNCED_CurrentLineLyricsObject = -1;
export let CurrentRendererStyle: 'bloom' | 'spring' = 'bloom';

export function setCurrentLyricsType(type: LyricsType | 'None'): void {
  CurrentLyricsType = type;
}

export function setCurrentRendererStyle(style: 'bloom' | 'spring'): void {
  CurrentRendererStyle = style;
}

export function isBloomRenderer(): boolean {
  return CurrentRendererStyle === 'bloom';
}

export function SetWordArrayInAllLines(): void {
  LyricsObject.Types.Syllable.Lines.forEach((_, i) => {
    LyricsObject.Types.Syllable.Lines[i].Syllables = { Lead: [] };
  });
}

export function SetWordArrayInCurentLine(): void {
  CurrentLineLyricsObject = LyricsObject.Types.Syllable.Lines.length - 1;
  if (CurrentLineLyricsObject >= 0) {
    LyricsObject.Types.Syllable.Lines[CurrentLineLyricsObject].Syllables = { Lead: [] };
  }
}

export function SetWordArrayInCurentLine_LINE_SYNCED(): void {
  LINE_SYNCED_CurrentLineLyricsObject = LyricsObject.Types.Line.Lines.length - 1;
  if (LINE_SYNCED_CurrentLineLyricsObject >= 0) {
    LyricsObject.Types.Line.Lines[LINE_SYNCED_CurrentLineLyricsObject].Syllables = { Lead: [] };
  }
}

export function ClearLyricsContentArrays(): void {
  LyricsObject.Types.Syllable.Lines = [];
  LyricsObject.Types.Line.Lines = [];
  LyricsObject.Types.Static.Lines = [];
  CurrentLineLyricsObject = -1;
  LINE_SYNCED_CurrentLineLyricsObject = -1;
  CurrentLyricsType = 'None';
}

export interface SpicyTrackLineMeta {
  index: number;
  startTimeMs: number;
  endTimeMs: number;
  isDotLine?: boolean;
  isBackgroundOnly?: boolean;
  oppositeAligned?: boolean;
}

/**
 * Registers rendered EchoVault lyric DOM nodes into Spicy Lyrics' global LyricsObject
 * so TimeSetter and Animate drive them directly inside the rAF loop with zero React re-renders.
 */
export function bindRenderedLinesToLyricsObject(
  lyric: LyricRecord,
  lineMetaList: SpicyTrackLineMeta[],
  lineElements: Array<HTMLElement | null>
): LyricsType {
  ClearLyricsContentArrays();

  const type: LyricsType =
    lyric.syncMode === 'word' ? 'Syllable' : lyric.syncMode === 'line' ? 'Line' : 'Static';
  setCurrentLyricsType(type);

  if (type === 'Static') {
    for (let i = 0; i < lineElements.length; i++) {
      const el = lineElements[i];
      if (!el) continue;
      LyricsObject.Types.Static.Lines.push({ HTMLElement: el });
    }
    return type;
  }

  for (let i = 0; i < lineMetaList.length; i++) {
    const meta = lineMetaList[i];
    const el = lineElements[i];
    if (!el) continue;

    if (meta.isDotLine) {
      const dotNodes = Array.from(el.querySelectorAll<HTMLElement>('[data-sl-dot="1"]'));
      const count = Math.max(1, dotNodes.length);
      const totalDur = Math.max(100, meta.endTimeMs - meta.startTimeMs);
      const leads: SyllableLead[] = dotNodes.map((dotEl, dIdx) => {
        const dStart = meta.startTimeMs + (totalDur * dIdx) / count;
        const dEnd = meta.startTimeMs + (totalDur * (dIdx + 1)) / count;
        return {
          HTMLElement: dotEl,
          StartTime: dStart,
          EndTime: dEnd,
          TotalTime: Math.max(40, dEnd - dStart),
          Dot: true,
        };
      });

      if (type === 'Syllable') {
        LyricsObject.Types.Syllable.Lines.push({
          HTMLElement: el,
          StartTime: meta.startTimeMs,
          EndTime: meta.endTimeMs,
          TotalTime: totalDur,
          Status: 'NotSung',
          DotLine: true,
          Syllables: { Lead: leads },
        });
      } else {
        LyricsObject.Types.Line.Lines.push({
          HTMLElement: el,
          StartTime: meta.startTimeMs,
          EndTime: meta.endTimeMs,
          TotalTime: totalDur,
          Status: 'NotSung',
          DotLine: true,
          Syllables: { Lead: leads },
        });
      }
      continue;
    }

    if (type === 'Line') {
      const romEl = el.querySelector<HTMLElement>('[data-sl-rom-row="main"]') ?? undefined;
      const bgRomEl = el.querySelector<HTMLElement>('[data-sl-rom-row="bg"]') ?? undefined;
      LyricsObject.Types.Line.Lines.push({
        HTMLElement: el,
        StartTime: meta.startTimeMs,
        EndTime: meta.endTimeMs,
        LeadEndTime: meta.endTimeMs,
        TotalTime: Math.max(100, meta.endTimeMs - meta.startTimeMs),
        Status: 'NotSung',
        BGLine: meta.isBackgroundOnly,
        OppositeAligned: meta.oppositeAligned,
        RomEl: romEl,
        BGRomEl: bgRomEl,
      });
      continue;
    }

    // Syllable mode: collect all [data-sl-word] and [data-sl-letter] nodes inside this line
    // Group words sharing the same flame group id (multi-syllable held words)
    const wordEls = Array.from(el.querySelectorAll<HTMLElement>('[data-sl-word]'));
    const leads: SyllableLead[] = [];
    const flameGroups = new Map<string, FlameGroup>();

    for (let w = 0; w < wordEls.length; w++) {
      const wEl = wordEls[w];
      const startMs = parseFloat(wEl.dataset.startMs || '0');
      const endMs = parseFloat(wEl.dataset.endMs || '0');
      const durMs = Math.max(40, endMs - startMs);
      const isBg = wEl.dataset.bg === '1';
      const isLetterGroup = wEl.dataset.slWord === 'group';
      const wordLettersAttr = parseInt(wEl.dataset.wordLetters || '0', 10);

      if (isLetterGroup) {
        const letterEls = Array.from(wEl.querySelectorAll<HTMLElement>('[data-sl-letter="1"]'));
        const count = Math.max(1, letterEls.length);
        const letters: SplitLetterItem[] = letterEls.map((lEl, lIdx) => {
          const lStart = startMs + (durMs * lIdx) / count;
          const lEnd = startMs + (durMs * (lIdx + 1)) / count;
          return {
            HTMLElement: lEl,
            StartTime: lStart,
            EndTime: lEnd,
            TotalTime: Math.max(20, lEnd - lStart),
            Emphasis: true,
            ...(isBg ? { BGLetter: true } : {}),
          };
        });

        const groupId = wEl.dataset.flameGroup;
        let flameGroup: FlameGroup | undefined;
        let flameOffset: number | undefined;
        if (groupId) {
          let existing = flameGroups.get(groupId);
          if (!existing) {
            existing = { Letters: [], StartTime: startMs, EndTime: endMs };
            flameGroups.set(groupId, existing);
          } else {
            existing.StartTime = Math.min(existing.StartTime, startMs);
            existing.EndTime = Math.max(existing.EndTime, endMs);
          }
          flameOffset = existing.Letters.length;
          existing.Letters.push(...letters);
          flameGroup = existing;
        }

        leads.push({
          HTMLElement: wEl,
          StartTime: startMs,
          EndTime: endMs,
          TotalTime: durMs,
          LetterGroup: true,
          Letters: letters,
          ...(isBg ? { BGWord: true } : {}),
          ...(wordLettersAttr > 0 ? { WordLetters: wordLettersAttr } : {}),
          ...(flameGroup ? { FlameGroup: flameGroup, FlameOffset: flameOffset } : {}),
        });
      } else {
        leads.push({
          HTMLElement: wEl,
          StartTime: startMs,
          EndTime: endMs,
          TotalTime: durMs,
          ...(isBg ? { BGWord: true } : {}),
          ...(wordLettersAttr > 0 ? { WordLetters: wordLettersAttr } : {}),
        });
      }
    }

    const collectRomWords = (selector: string): SyllableLead[] | undefined => {
      const nodes = Array.from(el.querySelectorAll<HTMLElement>(selector));
      if (nodes.length === 0) return undefined;
      return nodes.map((rEl) => {
        const startMs = parseFloat(rEl.dataset.startMs || '0');
        const endMs = parseFloat(rEl.dataset.endMs || '0');
        const durMs = Math.max(40, endMs - startMs);
        const wordLettersAttr = parseInt(rEl.dataset.wordLetters || '0', 10);
        return {
          HTMLElement: rEl,
          StartTime: startMs,
          EndTime: endMs,
          TotalTime: durMs,
          BGWord: rEl.dataset.bg === '1',
          ...(wordLettersAttr > 0 ? { WordLetters: wordLettersAttr } : {}),
        };
      });
    };

    const romWords = collectRomWords('[data-sl-rom-word="main"]');
    const bgRomWords = collectRomWords('[data-sl-rom-word="bg"]');

    LyricsObject.Types.Syllable.Lines.push({
      HTMLElement: el,
      StartTime: meta.startTimeMs,
      EndTime: meta.endTimeMs,
      LeadEndTime: meta.endTimeMs,
      TotalTime: Math.max(100, meta.endTimeMs - meta.startTimeMs),
      Status: 'NotSung',
      BGLine: meta.isBackgroundOnly,
      OppositeAligned: meta.oppositeAligned,
      Syllables: { Lead: leads },
      ...(romWords ? { RomWords: romWords } : {}),
      ...(bgRomWords ? { BGRomWords: bgRomWords } : {}),
    });
  }

  return type;
}
