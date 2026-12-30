// Port of https://github.com/Spikerko/spicy-lyrics/blob/main/src/utils/Lyrics/Animator/Lyrics/LyricsSetter.ts
// Only line Status is read by scrolling/focus helpers; words and letters are
// animated straight from their times, so they carry no status.

import { defaultLyricsStore, LyricsStore } from '../../lyrics';
import { timeOffset } from '../Shared';

export function TimeSetter(
  PreCurrentPosition: number,
  store: LyricsStore = defaultLyricsStore
): void {
  const CurrentPosition = PreCurrentPosition + timeOffset;
  const type = store.CurrentLyricsType;
  if (type !== 'Syllable' && type !== 'Line') return;
  const lines = store.Types[type].Lines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (CurrentPosition < line.StartTime) line.Status = 'NotSung';
    else if (CurrentPosition >= line.EndTime) line.Status = 'Sung';
    else line.Status = 'Active';
  }
}
