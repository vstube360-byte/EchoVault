// Port of https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/Animator/Shared.ts

export const IdleLyricsScale = 0.95;
export const IdleEmphasisLyricsScale = 0.95;
export const timeOffset = 0;
export const DurationTimeOffset = 0;
export const BlurMultiplier = 1.25;

// Adjust blur levels in low-quality mode for better performance
export const WordBlurs = {
  Emphasis: {
    min: 4,
    max: 14,
    LowQualityMode: {
      min: 1,
      max: 3,
    },
  },
  min: 3,
  max: 9,
  LowQualityMode: {
    min: 2,
    max: 6,
  },
};

// Spicy Lyrics Bloom Renderer defaults (used by EchoVault)
export const preHiddenDotLineMs = 250;
export const RefreshedMaxLetters = 7;
export const RefreshedMinLetters = 2;
export const MinLetterCapableDurationMs = 1000;

export function MinLetterCapableDuration(): number {
  return MinLetterCapableDurationMs;
}

export function IsLetterCapable(
  letterLength: number,
  totalDurationMs: number,
  isBackground = false
): boolean {
  if (isBackground) return false;
  return (
    letterLength >= RefreshedMinLetters &&
    letterLength <= RefreshedMaxLetters &&
    totalDurationMs >= MinLetterCapableDurationMs
  );
}
