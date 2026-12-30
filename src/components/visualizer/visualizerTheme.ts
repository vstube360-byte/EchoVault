export type VisualMode = 'drift' | 'crown' | 'tunnel';
export type VisualThemeId = 'track' | 'crimson' | 'mono' | 'violet';

export interface CircleThemePalette {
  id: VisualThemeId;
  label: string;
  rim: string;
  accent: string;
  glow: string;
  shadeOuter: string;
  shadeMid: string;
  fillTint: string;
  splitA: string;
  splitB: string;
}

export interface BeatContourWave {
  bins: Float32Array;
  dist: number;
  speed: number;
  ampScale: number;
  alpha: number;
  rotationOffset: number;
  color: string;
}

export interface TunnelRing {
  radius: number;
  alpha: number;
  width: number;
}

export interface DrumStreak {
  angle: number;
  dist: number;
  length: number;
  speed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface DustMote {
  angle: number;
  dist: number;
  speed: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
}

export function readThemeAccent(): string {
  if (typeof document === 'undefined') return '#E8A44C';
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--ev-accent').trim() || '#E8A44C'
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 232,
      parseInt(clean[1] + clean[1], 16) || 164,
      parseInt(clean[2] + clean[2], 16) || 76,
    ];
  }
  if (clean.length >= 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 232,
      parseInt(clean.slice(2, 4), 16) || 164,
      parseInt(clean.slice(4, 6), 16) || 76,
    ];
  }
  return [232, 164, 76];
}

export function buildPalette(
  themeId: VisualThemeId,
  trackColor?: string,
  accentOverride?: string
): CircleThemePalette {
  if (themeId === 'crimson') {
    return {
      id: 'crimson',
      label: 'Blood',
      rim: '#f4f4f5',
      accent: '#dc2626',
      glow: 'rgba(220, 38, 38, 0.28)',
      shadeOuter: 'rgba(153, 27, 27, 0.09)',
      shadeMid: 'rgba(220, 38, 38, 0.17)',
      fillTint: 'rgba(220, 38, 38, 0.28)',
      splitA: 'rgba(220, 38, 38, 0.55)',
      splitB: 'rgba(244, 244, 245, 0.48)',
    };
  }
  if (themeId === 'mono') {
    return {
      id: 'mono',
      label: 'Obsidian',
      rim: '#fafafa',
      accent: '#a1a1aa',
      glow: 'rgba(255, 255, 255, 0.16)',
      shadeOuter: 'rgba(161, 161, 170, 0.08)',
      shadeMid: 'rgba(212, 212, 216, 0.14)',
      fillTint: 'rgba(244, 244, 245, 0.22)',
      splitA: 'rgba(161, 161, 170, 0.5)',
      splitB: 'rgba(255, 255, 255, 0.45)',
    };
  }
  if (themeId === 'violet') {
    return {
      id: 'violet',
      label: 'Dusk',
      rim: '#f4f4f5',
      accent: '#9333ea',
      glow: 'rgba(147, 51, 234, 0.26)',
      shadeOuter: 'rgba(107, 33, 168, 0.09)',
      shadeMid: 'rgba(147, 51, 234, 0.17)',
      fillTint: 'rgba(147, 51, 234, 0.26)',
      splitA: 'rgba(168, 85, 247, 0.55)',
      splitB: 'rgba(244, 244, 245, 0.48)',
    };
  }

  const rawHex = accentOverride?.startsWith('#')
    ? accentOverride
    : trackColor?.startsWith('#')
      ? trackColor
      : readThemeAccent();
  const [r, g, b] = hexToRgb(rawHex);
  return {
    id: 'track',
    label: 'Artwork',
    rim: '#f4f4f5',
    accent: rawHex,
    glow: `rgba(${r}, ${g}, ${b}, 0.34)`,
    shadeOuter: `rgba(${r}, ${g}, ${b}, 0.11)`,
    shadeMid: `rgba(${r}, ${g}, ${b}, 0.22)`,
    fillTint: `rgba(${r}, ${g}, ${b}, 0.30)`,
    splitA: `rgba(${r}, ${g}, ${b}, 0.58)`,
    splitB: 'rgba(244, 244, 245, 0.48)',
  };
}

export function drawClosedSmoothWave(
  ctx: CanvasRenderingContext2D,
  xs: Float32Array,
  ys: Float32Array,
  count: number,
  strokeStyle: string | null,
  lineWidth: number,
  fillStyle: string | null
) {
  if (count < 3) return;
  ctx.beginPath();
  ctx.moveTo((xs[count - 1] + xs[0]) * 0.5, (ys[count - 1] + ys[0]) * 0.5);
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? i + 1 : 0;
    ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[next]) * 0.5, (ys[i] + ys[next]) * 0.5);
  }
  ctx.closePath();

  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}
