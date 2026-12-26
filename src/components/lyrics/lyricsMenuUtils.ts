import { LyricWord } from '../../types/music';

export const DEFAULT_LYRIC_LEAD_SEC = 0.28;

export interface MenuAnchor {
  top: number;
  left: number;
  openUp: boolean;
}

export function computeMenuPosition(
  triggerEl: HTMLElement | null,
  menuWidth: number,
  estimatedHeight: number
): MenuAnchor | null {
  if (!triggerEl) return null;
  const rect = triggerEl.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 16;
  const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight + 16;
  const left = Math.max(
    12,
    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12)
  );
  const top = openUp
    ? Math.max(12, rect.top - 8)
    : Math.min(window.innerHeight - 16, rect.bottom + 8);
  return { top, left, openUp };
}

export function groupWordsIntoClusters(words: LyricWord[]): LyricWord[][] {
  const clusters: LyricWord[][] = [];
  let current: LyricWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    current.push(w);
    if (!w.joinWithNext || i === words.length - 1) {
      clusters.push(current);
      current = [];
    }
  }
  return clusters;
}
