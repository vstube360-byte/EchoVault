export type ThemeId =
  | 'dynamic'
  | 'obsidian-amber'
  | 'nordic-slate'
  | 'emerald-tape'
  | 'crimson-vinyl'
  | 'espresso-brass'
  | 'ivory-studio';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  mode: 'dark' | 'light';
  bgSwatch: string;
  surfaceSwatch: string;
  accentSwatch: string;
  metaThemeColor: string;
  isDynamic?: boolean;
}

export interface DynamicArtworkPalette {
  bg: string;
  sidebar: string;
  surface: string;
  elevated: string;
  border: string;
  hover: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  playBg: string;
  playInk: string;
  sliderTrack: string;
  scrollThumb: string;
  wordDim: string;
  wordLit: string;
  wordDone: string;
  wordGlow: string;
  artPrimary: string;
  artSecondary: string;
  artDeep: string;
}

export const ECHOVAULT_THEMES: ThemeDefinition[] = [
  {
    id: 'dynamic',
    name: 'Song Artwork',
    mode: 'dark',
    bgSwatch: '#13111A',
    surfaceSwatch: '#1D1A26',
    accentSwatch: '#E8A44C',
    metaThemeColor: '#0E0D12',
    isDynamic: true,
  },
  {
    id: 'obsidian-amber',
    name: 'Obsidian Amber',
    mode: 'dark',
    bgSwatch: '#090A0D',
    surfaceSwatch: '#14171F',
    accentSwatch: '#E8A44C',
    metaThemeColor: '#090A0D',
  },
  {
    id: 'nordic-slate',
    name: 'Nordic Slate',
    mode: 'dark',
    bgSwatch: '#090D14',
    surfaceSwatch: '#121925',
    accentSwatch: '#72B4E8',
    metaThemeColor: '#090D14',
  },
  {
    id: 'emerald-tape',
    name: 'Emerald Tape',
    mode: 'dark',
    bgSwatch: '#080E0C',
    surfaceSwatch: '#111B17',
    accentSwatch: '#4BC68D',
    metaThemeColor: '#080E0C',
  },
  {
    id: 'crimson-vinyl',
    name: 'Crimson Vinyl',
    mode: 'dark',
    bgSwatch: '#0F0A0C',
    surfaceSwatch: '#1A1216',
    accentSwatch: '#E66A7A',
    metaThemeColor: '#0F0A0C',
  },
  {
    id: 'espresso-brass',
    name: 'Espresso Brass',
    mode: 'dark',
    bgSwatch: '#0E0B09',
    surfaceSwatch: '#191410',
    accentSwatch: '#DC9756',
    metaThemeColor: '#0E0B09',
  },
  {
    id: 'ivory-studio',
    name: 'Ivory Studio',
    mode: 'light',
    bgSwatch: '#F5F3EE',
    surfaceSwatch: '#EAE6DD',
    accentSwatch: '#B86A1B',
    metaThemeColor: '#F5F3EE',
  },
];

const THEME_STORAGE_KEY = 'echovault_theme_v2';

const DYNAMIC_CSS_VARS = [
  '--ev-bg',
  '--ev-sidebar',
  '--ev-surface',
  '--ev-elevated',
  '--ev-border',
  '--ev-hover',
  '--ev-text',
  '--ev-muted',
  '--ev-accent',
  '--ev-accent-soft',
  '--ev-on-accent',
  '--ev-play-bg',
  '--ev-play-ink',
  '--ev-slider-track',
  '--ev-scroll-thumb',
  '--ev-word-dim',
  '--ev-word-lit',
  '--ev-word-done',
  '--ev-word-glow',
  '--ev-art-primary',
  '--ev-art-secondary',
  '--ev-art-deep',
] as const;

const paletteCache = new Map<string, DynamicArtworkPalette>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [(h / 6) * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = clamp(s, 0, 1);
  const ln = clamp(l, 0, 1);

  if (sn === 0) {
    const val = Math.round(ln * 255);
    return [val, val, val];
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return [
    Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hn) * 255),
    Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return null;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const n = c / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Builds a complete WCAG AA/AAA-legible studio palette harmonized to the artwork's
 * extracted primary, secondary, and base hues.
 */
export function buildDynamicPaletteFromHsl(
  baseHue: number,
  baseSat: number,
  accentHue: number,
  accentSat: number,
  accentLight: number,
  secondaryHue: number,
  secondarySat: number
): DynamicArtworkPalette {
  const surfaceSat = clamp(baseSat * 0.45, 0.12, 0.34);
  const bgRgb = hslToRgb(baseHue, surfaceSat, 0.055);
  const sidebarRgb = hslToRgb(baseHue, clamp(surfaceSat + 0.02, 0.12, 0.36), 0.078);
  const surfaceRgb = hslToRgb(baseHue, clamp(surfaceSat + 0.02, 0.12, 0.36), 0.105);
  const elevatedRgb = hslToRgb(baseHue, clamp(surfaceSat + 0.04, 0.14, 0.38), 0.145);

  const textRgb = hslToRgb(baseHue, clamp(surfaceSat * 0.45, 0.06, 0.18), 0.95);
  const mutedRgb = hslToRgb(baseHue, clamp(surfaceSat * 0.55, 0.08, 0.22), 0.67);
  const tintLightRgb = hslToRgb(accentHue, clamp(accentSat * 0.45, 0.16, 0.45), 0.86);

  // Boost accent so it is vivid and crisp against dark artwork-tinted surfaces
  const finalAccentSat = clamp(Math.max(accentSat, 0.42), 0.35, 0.88);
  const finalAccentLight = clamp(accentLight, 0.58, 0.72);
  const accentRgb = hslToRgb(accentHue, finalAccentSat, finalAccentLight);
  const accentSoftRgb = hslToRgb(
    accentHue,
    clamp(finalAccentSat * 0.92, 0.35, 0.88),
    clamp(finalAccentLight + 0.14, 0.72, 0.86)
  );
  const secRgb = hslToRgb(
    secondaryHue,
    clamp(Math.max(secondarySat, 0.38), 0.32, 0.82),
    0.58
  );
  const deepRgb = hslToRgb(baseHue, clamp(baseSat * 0.55, 0.16, 0.42), 0.12);

  // Choose dark or light ink on accent buttons based on WCAG relative luminance
  const accentLum = relativeLuminance(accentRgb[0], accentRgb[1], accentRgb[2]);
  const onAccent = accentLum > 0.34 ? '#090A0D' : '#FFFFFF';

  const bg = rgbToHex(bgRgb[0], bgRgb[1], bgRgb[2]);
  const accent = rgbToHex(accentRgb[0], accentRgb[1], accentRgb[2]);
  const accentSoft = rgbToHex(accentSoftRgb[0], accentSoftRgb[1], accentSoftRgb[2]);
  const text = rgbToHex(textRgb[0], textRgb[1], textRgb[2]);

  return {
    bg,
    sidebar: rgbToHex(sidebarRgb[0], sidebarRgb[1], sidebarRgb[2]),
    surface: rgbToHex(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]),
    elevated: rgbToHex(elevatedRgb[0], elevatedRgb[1], elevatedRgb[2]),
    border: `rgba(${tintLightRgb[0]}, ${tintLightRgb[1]}, ${tintLightRgb[2]}, 0.11)`,
    hover: `rgba(${tintLightRgb[0]}, ${tintLightRgb[1]}, ${tintLightRgb[2]}, 0.075)`,
    text,
    muted: rgbToHex(mutedRgb[0], mutedRgb[1], mutedRgb[2]),
    accent,
    accentSoft,
    onAccent,
    playBg: text,
    playInk: bg,
    sliderTrack: `rgba(${tintLightRgb[0]}, ${tintLightRgb[1]}, ${tintLightRgb[2]}, 0.2)`,
    scrollThumb: `rgba(${tintLightRgb[0]}, ${tintLightRgb[1]}, ${tintLightRgb[2]}, 0.2)`,
    wordDim: `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, 0.34)`,
    wordLit: '#FFFFFF',
    wordDone: `rgba(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}, 0.34)`,
    wordGlow: `rgba(${accentSoftRgb[0]}, ${accentSoftRgb[1]}, ${accentSoftRgb[2]}, 0.56)`,
    artPrimary: accent,
    artSecondary: rgbToHex(secRgb[0], secRgb[1], secRgb[2]),
    artDeep: rgbToHex(deepRgb[0], deepRgb[1], deepRgb[2]),
  };
}

export function buildPaletteFromHex(hex?: string | null): DynamicArtworkPalette {
  const rgb = hex ? hexToRgb(hex) : null;
  if (!rgb) {
    return buildDynamicPaletteFromHsl(34, 0.35, 34, 0.76, 0.62, 18, 0.55);
  }
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  return buildDynamicPaletteFromHsl(
    h,
    Math.max(s, 0.24),
    h,
    Math.max(s, 0.45),
    clamp(l, 0.58, 0.7),
    (h + 34) % 360,
    Math.max(s * 0.85, 0.35)
  );
}

/**
 * Extracts a multi-hue palette (primary vibrant accent, secondary harmonic accent,
 * and tinted atmospheric base) directly from the currently playing song's cover art.
 */
export function extractArtworkPalette(
  imageUrl?: string | null,
  fallbackHex?: string | null
): Promise<DynamicArtworkPalette> {
  const cacheKey = imageUrl || fallbackHex || '__default__';
  const cached = paletteCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  if (!imageUrl || typeof document === 'undefined') {
    const pal = buildPaletteFromHex(fallbackHex);
    paletteCache.set(cacheKey, pal);
    return Promise.resolve(pal);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 36;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          const fallback = buildPaletteFromHex(fallbackHex);
          paletteCache.set(cacheKey, fallback);
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        // 24 hue buckets (15 degrees each) to find dominant base & vibrant accents
        const buckets = Array.from({ length: 24 }, () => ({
          weight: 0,
          vibrantScore: 0,
          hSum: 0,
          sSum: 0,
          lSum: 0,
          count: 0,
        }));

        let sumSin = 0;
        let sumCos = 0;
        let totalSat = 0;
        let totalCount = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          if (l < 0.06 || l > 0.95) continue;

          const rad = (h * Math.PI) / 180;
          const chromaticWeight = 0.2 + s * 1.4;
          sumSin += Math.sin(rad) * chromaticWeight;
          sumCos += Math.cos(rad) * chromaticWeight;
          totalSat += s;
          totalCount++;

          const bucketIdx = Math.min(23, Math.floor(h / 15));
          const b = buckets[bucketIdx];
          // Prefer rich, mid-luminance saturated tones for primary accent
          const lumBell = 1 - Math.abs(l - 0.52) * 1.45;
          const vibrancy = Math.max(0.05, lumBell) * (0.15 + Math.pow(s, 1.35) * 2.4);

          b.weight += chromaticWeight;
          b.vibrantScore += vibrancy;
          b.hSum += h;
          b.sSum += s;
          b.lSum += l;
          b.count++;
        }

        if (totalCount === 0) {
          const fallback = buildPaletteFromHex(fallbackHex);
          paletteCache.set(cacheKey, fallback);
          resolve(fallback);
          return;
        }

        const avgSat = totalSat / totalCount;
        const avgHue = ((Math.atan2(sumSin, sumCos) * 180) / Math.PI + 360) % 360;

        const populated = buckets
          .filter((b) => b.count > 0)
          .map((b) => ({
            hue: b.hSum / b.count,
            sat: b.sSum / b.count,
            light: b.lSum / b.count,
            weight: b.weight,
            vibrantScore: b.vibrantScore,
          }));

        // Best vibrant bucket for accent
        const byVibrant = [...populated].sort((a, b) => b.vibrantScore - a.vibrantScore);
        // Most prominent bucket for deep ambient base tint
        const byWeight = [...populated].sort((a, b) => b.weight - a.weight);

        const primary = byVibrant[0] ?? { hue: avgHue, sat: avgSat, light: 0.62 };
        const base = byWeight[0] ?? primary;

        // Distinct secondary hue (>= 32 deg away) for ambient glow & lyrics aura
        const secondary =
          byVibrant.find((b) => hueDistance(b.hue, primary.hue) >= 32) ?? {
            hue: (primary.hue + 38) % 360,
            sat: Math.max(primary.sat * 0.85, 0.35),
            light: 0.58,
          };

        // Monochrome / grayscale cover art handling
        const isMonochrome = avgSat < 0.09 && primary.sat < 0.14;
        const palette = isMonochrome
          ? buildDynamicPaletteFromHsl(
              base.hue,
              0.08,
              primary.hue,
              0.12,
              0.74,
              (primary.hue + 20) % 360,
              0.12
            )
          : buildDynamicPaletteFromHsl(
              base.hue,
              Math.max(base.sat, avgSat),
              primary.hue,
              primary.sat,
              primary.light,
              secondary.hue,
              secondary.sat
            );

        paletteCache.set(cacheKey, palette);
        if (paletteCache.size > 80) {
          const firstKey = paletteCache.keys().next().value;
          if (firstKey) paletteCache.delete(firstKey);
        }
        resolve(palette);
      } catch {
        const fallback = buildPaletteFromHex(fallbackHex);
        paletteCache.set(cacheKey, fallback);
        resolve(fallback);
      }
    };
    img.onerror = () => {
      const fallback = buildPaletteFromHex(fallbackHex);
      paletteCache.set(cacheKey, fallback);
      resolve(fallback);
    };
    img.src = imageUrl;
  });
}

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && ECHOVAULT_THEMES.some((t) => t.id === raw)) {
      return raw as ThemeId;
    }
  } catch {
    // Ignore storage error
  }
  return 'dynamic';
}

export function clearDynamicThemeVars(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const key of DYNAMIC_CSS_VARS) {
    root.style.removeProperty(key);
  }
}

export function applyDynamicPaletteToDocument(palette: DynamicArtworkPalette): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', 'dynamic');
  root.classList.add('dark');

  root.style.setProperty('--ev-bg', palette.bg);
  root.style.setProperty('--ev-sidebar', palette.sidebar);
  root.style.setProperty('--ev-surface', palette.surface);
  root.style.setProperty('--ev-elevated', palette.elevated);
  root.style.setProperty('--ev-border', palette.border);
  root.style.setProperty('--ev-hover', palette.hover);
  root.style.setProperty('--ev-text', palette.text);
  root.style.setProperty('--ev-muted', palette.muted);
  root.style.setProperty('--ev-accent', palette.accent);
  root.style.setProperty('--ev-accent-soft', palette.accentSoft);
  root.style.setProperty('--ev-on-accent', palette.onAccent);
  root.style.setProperty('--ev-play-bg', palette.playBg);
  root.style.setProperty('--ev-play-ink', palette.playInk);
  root.style.setProperty('--ev-slider-track', palette.sliderTrack);
  root.style.setProperty('--ev-scroll-thumb', palette.scrollThumb);
  root.style.setProperty('--ev-word-dim', palette.wordDim);
  root.style.setProperty('--ev-word-lit', palette.wordLit);
  root.style.setProperty('--ev-word-done', palette.wordDone);
  root.style.setProperty('--ev-word-glow', palette.wordGlow);
  root.style.setProperty('--ev-art-primary', palette.artPrimary);
  root.style.setProperty('--ev-art-secondary', palette.artSecondary);
  root.style.setProperty('--ev-art-deep', palette.artDeep);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', palette.bg);
  }
}

export function applyThemeToDocument(
  themeId: ThemeId,
  dynamicPalette?: DynamicArtworkPalette | null
): void {
  const def = ECHOVAULT_THEMES.find((t) => t.id === themeId) ?? ECHOVAULT_THEMES[0];
  const root = document.documentElement;

  if (def.id === 'dynamic') {
    applyDynamicPaletteToDocument(dynamicPalette ?? buildPaletteFromHex(null));
  } else {
    clearDynamicThemeVars();
    root.setAttribute('data-theme', def.id);
    if (def.mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', def.metaThemeColor);
    }
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, def.id);
  } catch {
    // Ignore storage error
  }
}
