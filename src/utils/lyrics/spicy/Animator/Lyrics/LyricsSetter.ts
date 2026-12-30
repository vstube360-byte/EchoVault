// Port of https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/Animator/Lyrics/LyricsSetter.ts
// Only line Status is read by scrolling/focus helpers; words and letters are
// animated straight from their times, so they carry no status.

import { CurrentLyricsType, LyricsObject } from '../../lyrics';
import { timeOffset } from '../Shared';

export function TimeSetter(PreCurrentPosition: number): void {
  const CurrentPosition = PreCurrentPosition + timeOffset;
  if (CurrentLyricsType !== 'Syllable' && CurrentLyricsType !== 'Line') return;
  const lines = LyricsObject.Types[CurrentLyricsType].Lines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (CurrentPosition < line.StartTime) line.Status = 'NotSung';
    else if (CurrentPosition >= line.EndTime) line.Status = 'Sung';
    else line.Status = 'Active';
  }
}
