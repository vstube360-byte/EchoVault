export type ThemeId =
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
}

export const ECHOVAULT_THEMES: ThemeDefinition[] = [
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

const THEME_STORAGE_KEY = 'echovault_theme_v1';

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && ECHOVAULT_THEMES.some((t) => t.id === raw)) {
      return raw as ThemeId;
    }
  } catch {
    // Ignore storage error
  }
  return 'obsidian-amber';
}

export function applyThemeToDocument(themeId: ThemeId): void {
  const def = ECHOVAULT_THEMES.find((t) => t.id === themeId) ?? ECHOVAULT_THEMES[0];
  const root = document.documentElement;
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

  try {
    localStorage.setItem(THEME_STORAGE_KEY, def.id);
  } catch {
    // Ignore storage error
  }
}
