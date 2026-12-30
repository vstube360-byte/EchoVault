import { NavSection } from '../types/music';

export interface AppRouteState {
  section: NavSection;
  album: string | null;
  artist: string | null;
  playlistId: string | null;
}

const STATIC_SECTION_TO_PATH: Record<NavSection, string> = {
  songs: '/songs',
  albums: '/albums',
  artists: '/artists',
  playlists: '/playlists',
  recent: '/recent',
  storage: '/storage',
  trash: '/trash',
};

const PATH_TO_SECTION: Record<string, NavSection> = {
  songs: 'songs',
  albums: 'albums',
  artists: 'artists',
  playlists: 'playlists',
  recent: 'recent',
  storage: 'storage',
  trash: 'trash',
  recycle: 'trash',
};

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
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
  return STATIC_SECTION_TO_PATH[route.section] || '/songs';
}

export function parseRouteFromPathname(
  pathname: string,
  fallbackSection: NavSection = 'songs'
): { route: AppRouteState; matchedExplicitPath: boolean } {
  const safeFallback: NavSection = PATH_TO_SECTION[fallbackSection] ?? 'songs';
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') {
    return {
      route: { section: safeFallback, album: null, artist: null, playlistId: null },
      matchedExplicitPath: false,
    };
  }

  const segments = clean.split('/').filter(Boolean);
  const head = segments[0]?.toLowerCase() ?? '';
  const mappedSection = PATH_TO_SECTION[head];

  if (!mappedSection) {
    return {
      route: { section: safeFallback, album: null, artist: null, playlistId: null },
      matchedExplicitPath: false,
    };
  }

  if (mappedSection === 'albums' && segments[1]) {
    return {
      route: {
        section: 'albums',
        album: safeDecode(segments.slice(1).join('/')),
        artist: null,
        playlistId: null,
      },
      matchedExplicitPath: true,
    };
  }

  if (mappedSection === 'artists' && segments[1]) {
    return {
      route: {
        section: 'artists',
        album: null,
        artist: safeDecode(segments.slice(1).join('/')),
        playlistId: null,
      },
      matchedExplicitPath: true,
    };
  }

  if (mappedSection === 'playlists' && segments[1]) {
    return {
      route: {
        section: 'playlists',
        album: null,
        artist: null,
        playlistId: safeDecode(segments.slice(1).join('/')),
      },
      matchedExplicitPath: true,
    };
  }

  return {
    route: { section: mappedSection, album: null, artist: null, playlistId: null },
    matchedExplicitPath: true,
  };
}

export function getDocumentTitleForRoute(route: AppRouteState, playlistName?: string): string {
  if (route.section === 'albums' && route.album) {
    return `${route.album} · EchoVault`;
  }
  if (route.section === 'artists' && route.artist) {
    return `${route.artist} · EchoVault`;
  }
  if (route.section === 'playlists' && route.playlistId && playlistName?.trim()) {
    return `${playlistName.trim()} · EchoVault`;
  }
  const labels: Record<NavSection, string> = {
    songs: 'Songs',
    albums: 'Albums',
    artists: 'Artists',
    playlists: 'Playlists',
    recent: 'Recently Added',
    storage: 'Offline Storage',
    trash: 'Recycle Bin',
  };
  return `${labels[route.section] ?? 'EchoVault'} · EchoVault`;
}
