import { NavSection } from '../types/music';

export interface AppRouteState {
  section: NavSection;
  album: string | null;
  artist: string | null;
  playlistId: string | null;
}

const VALID_SECTIONS = new Set<NavSection>([
  'songs',
  'albums',
  'artists',
  'playlists',
  'recent',
  'favorites',
  'trash',
  'storage',
]);

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parseRouteFromPathname(
  pathname: string,
  fallbackSection: NavSection = 'songs'
): { route: AppRouteState; matchedExplicitPath: boolean } {
  const cleaned = pathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/' || cleaned === '/index.html') {
    return {
      route: {
        section: fallbackSection,
        album: null,
        artist: null,
        playlistId: null,
      },
      matchedExplicitPath: false,
    };
  }

  const parts = cleaned.split('/').filter(Boolean);
  const first = parts[0]?.toLowerCase() as NavSection;

  if (!VALID_SECTIONS.has(first)) {
    return {
      route: {
        section: fallbackSection,
        album: null,
        artist: null,
        playlistId: null,
      },
      matchedExplicitPath: false,
    };
  }

  const second = parts.length > 1 ? safeDecode(parts.slice(1).join('/')) : null;

  return {
    route: {
      section: first,
      album: first === 'albums' ? second : null,
      artist: first === 'artists' ? second : null,
      playlistId: first === 'playlists' ? second : null,
    },
    matchedExplicitPath: true,
  };
}

export function buildPathFromRoute(route: AppRouteState): string {
  if (route.section === 'albums' && route.album) {
    return `/albums/${encodeURIComponent(route.album)}`;
  }
  if (route.section === 'artists' && route.artist) {
    return `/artists/${encodeURIComponent(route.artist)}`;
  }
  if (route.section === 'playlists' && route.playlistId) {
    return `/playlists/${encodeURIComponent(route.playlistId)}`;
  }
  return `/${route.section}`;
}

export function getDocumentTitleForRoute(
  route: AppRouteState,
  playlistName?: string | null
): string {
  const base = 'EchoVault';
  if (route.section === 'albums' && route.album) {
    return `${route.album} · Albums — ${base}`;
  }
  if (route.section === 'artists' && route.artist) {
    return `${route.artist} · Artists — ${base}`;
  }
  if (route.section === 'playlists' && playlistName) {
    return `${playlistName} · Playlists — ${base}`;
  }

  const labels: Record<NavSection, string> = {
    songs: 'Songs',
    albums: 'Albums',
    artists: 'Artists',
    playlists: 'Playlists',
    recent: 'Recently Added',
    favorites: 'Favorites',
    trash: 'Recycle Bin',
    storage: 'Offline Storage',
  };

  return `${labels[route.section]} — ${base}`;
}
