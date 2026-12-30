import { getAllAudioBlobIds, getAudioBlob } from '../db/vaultDb';
import { TrackRecord } from '../types/music';

const SHELL_CACHE_NAME = 'echovault-shell-v1';
const RUNTIME_CACHE_NAME = 'echovault-runtime-v2';
const MEDIA_CACHE_NAME = 'echovault-media-v1';
const OFFLINE_META_KEY = 'echovault_offline_bundle_v1';

export interface OfflineStatusSnapshot {
  isReady: boolean;
  swActive: boolean;
  swControlling: boolean;
  cachedShellAssets: number;
  cachedTracksCount: number;
  totalTracksCount: number;
  persistedStorage: boolean;
  lastSyncedAt: number | null;
}

export interface OfflinePrepProgress {
  phase: 'service-worker' | 'app-shell' | 'library' | 'done';
  percent: number;
  label: string;
}

interface StoredOfflineMeta {
  lastSyncedAt: number;
  cachedAssets: number;
}

function readOfflineMeta(): StoredOfflineMeta | null {
  try {
    const raw = localStorage.getItem(OFFLINE_META_KEY);
    return raw ? (JSON.parse(raw) as StoredOfflineMeta) : null;
  } catch {
    return null;
  }
}

function writeOfflineMeta(meta: StoredOfflineMeta): void {
  try {
    localStorage.setItem(OFFLINE_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

export async function inspectOfflineStatus(tracks: TrackRecord[]): Promise<OfflineStatusSnapshot> {
  const meta = readOfflineMeta();
  let swActive = false;
  let swControlling = false;
  let cachedShellAssets = 0;
  let persistedStorage = false;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    swControlling = Boolean(navigator.serviceWorker.controller);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      swActive = Boolean(reg?.active || reg?.waiting || reg?.installing);
    } catch {
      swActive = swControlling;
    }
  }

  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      for (const name of names) {
        const c = await caches.open(name);
        const keys = await c.keys();
        cachedShellAssets += keys.length;
      }
    } catch {
      // ignore Cache API restrictions
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
    try {
      persistedStorage = await navigator.storage.persisted();
    } catch {
      persistedStorage = false;
    }
  }

  let cachedTracksCount = 0;
  try {
    const blobIds = await getAllAudioBlobIds();
    for (const track of tracks) {
      if (blobIds.has(track.id)) cachedTracksCount++;
    }
  } catch {
    cachedTracksCount = 0;
  }

  const isReady = (swActive || swControlling) && cachedShellAssets >= 3 && Boolean(meta?.lastSyncedAt);

  return {
    isReady,
    swActive,
    swControlling,
    cachedShellAssets,
    cachedTracksCount,
    totalTracksCount: tracks.length,
    persistedStorage,
    lastSyncedAt: meta?.lastSyncedAt ?? null,
  };
}

function collectSameOriginLoadedUrls(tracks: TrackRecord[]): {
  shellUrls: string[];
  runtimeUrls: string[];
  mediaUrls: string[];
} {
  const origin = window.location.origin;
  const shellSet = new Set<string>([
    `${origin}/`,
    `${origin}/index.html`,
    window.location.href.split('#')[0],
  ]);

  const mediaSet = new Set<string>([
    `${origin}/icon.svg`,
    `${origin}/apple-touch-icon.png`,
    `${origin}/pwa-192x192.png`,
    `${origin}/pwa-512x512.png`,
    `${origin}/pwa-maskable-512x512.png`,
  ]);

  const runtimeSet = new Set<string>([
    `${origin}/manifest.webmanifest`,
  ]);

  // Capture every loaded script, stylesheet, module, and font asset from the current runtime
  if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    for (const entry of entries) {
      const urlStr = entry.name;
      if (!urlStr || urlStr.startsWith('blob:') || urlStr.startsWith('data:')) continue;
      try {
        const parsed = new URL(urlStr);
        if (parsed.origin !== origin) continue;
        if (
          parsed.pathname.startsWith('/api/') ||
          parsed.pathname.startsWith('/node_modules/') ||
          parsed.pathname.startsWith('/@')
        ) {
          continue;
        }
        if (/\.(png|jpg|jpeg|svg|ico|webp)$/i.test(parsed.pathname)) {
          mediaSet.add(parsed.href);
        } else {
          runtimeSet.add(parsed.href);
        }
      } catch {
        // skip invalid URLs
      }
    }
  }

  // Capture script and link tags directly from DOM in case performance buffer trimmed them
  document.querySelectorAll<HTMLScriptElement>('script[src]').forEach((el) => {
    try {
      const u = new URL(el.src, origin);
      if (u.origin === origin && !u.pathname.startsWith('/api/')) {
        runtimeSet.add(u.href);
      }
    } catch {
      // ignore
    }
  });

  document.querySelectorAll<HTMLLinkElement>('link[href]').forEach((el) => {
    try {
      const u = new URL(el.href, origin);
      if (u.origin === origin && !u.pathname.startsWith('/api/')) {
        if (/\.(png|jpg|jpeg|svg|ico|webp)$/i.test(u.pathname)) {
          mediaSet.add(u.href);
        } else {
          runtimeSet.add(u.href);
        }
      }
    } catch {
      // ignore
    }
  });

  // Capture all album artwork URLs for tracks in the library
  for (const track of tracks) {
    if (track.artworkUrl && !track.artworkUrl.startsWith('data:') && !track.artworkUrl.startsWith('blob:')) {
      try {
        const u = new URL(track.artworkUrl, origin);
        if (u.origin === origin) {
          mediaSet.add(u.href);
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    shellUrls: Array.from(shellSet),
    runtimeUrls: Array.from(runtimeSet),
    mediaUrls: Array.from(mediaSet),
  };
}

async function cacheUrlList(
  cacheName: string,
  urls: string[],
  onStep: () => void
): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  const cache = await caches.open(cacheName);
  let saved = 0;

  // Fetch in small concurrent batches so caching is fast and responsive
  const batchSize = 6;
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (url) => {
        try {
          const response = await fetch(url, { credentials: 'same-origin', cache: 'default' });
          if (response.ok || response.type === 'opaque') {
            await cache.put(url, response.clone());
            saved++;
          }
        } catch {
          // If already cached from an earlier pass, keep it
          const existing = await cache.match(url);
          if (existing) saved++;
        } finally {
          onStep();
        }
      })
    );
  }
  return saved;
}

/**
 * Actively warms the Service Worker, Cache Storage (app shell, JS/CSS modules, artwork, icons),
 * persistent storage permission, and verifies all IndexedDB audio blobs so EchoVault opens
 * and plays smoothly even when Wi-Fi is completely turned off.
 */
export async function prepareAppForOffline(
  tracks: TrackRecord[],
  onProgress?: (progress: OfflinePrepProgress) => void
): Promise<OfflineStatusSnapshot> {
  onProgress?.({
    phase: 'service-worker',
    percent: 8,
    label: 'Activating offline service worker...',
  });

  // 1. Ensure Service Worker is active & ready
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        reg.update().catch(() => {});
      }
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => window.setTimeout(resolve, 3500)),
      ]);
    } catch {
      // Continue caching even if SW check times out
    }
  }

  // 2. Request persistent storage so iPadOS / Chromium protects offline audio & cache
  if (navigator.storage?.persist) {
    try {
      await navigator.storage.persist();
    } catch {
      // Non-fatal
    }
  }

  // 3. Cache app shell HTML, runtime JS/CSS modules, icons, and track artwork
  const { shellUrls, runtimeUrls, mediaUrls } = collectSameOriginLoadedUrls(tracks);
  const totalItems = Math.max(1, shellUrls.length + runtimeUrls.length + mediaUrls.length + tracks.length);
  let completed = 0;

  const report = (phase: OfflinePrepProgress['phase'], label: string) => {
    completed++;
    const pct = Math.min(96, Math.max(12, Math.round(12 + (completed / totalItems) * 84)));
    onProgress?.({ phase, percent: pct, label });
  };

  onProgress?.({
    phase: 'app-shell',
    percent: 16,
    label: 'Downloading app shell & interface...',
  });

  let cachedTotal = 0;
  cachedTotal += await cacheUrlList(SHELL_CACHE_NAME, shellUrls, () =>
    report('app-shell', 'Caching offline entry shell...')
  );
  cachedTotal += await cacheUrlList(RUNTIME_CACHE_NAME, runtimeUrls, () =>
    report('app-shell', 'Caching app scripts & styles...')
  );
  cachedTotal += await cacheUrlList(MEDIA_CACHE_NAME, mediaUrls, () =>
    report('app-shell', 'Caching icons & album artwork...')
  );

  // 4. Verify every track's audio blob exists locally in IndexedDB
  let verifiedTracks = 0;
  for (const track of tracks) {
    const blob = await getAudioBlob(track.id);
    if (blob && blob.size > 0) {
      verifiedTracks++;
    }
    report('library', `Verifying offline audio (${verifiedTracks}/${tracks.length})...`);
  }

  writeOfflineMeta({
    lastSyncedAt: Date.now(),
    cachedAssets: cachedTotal,
  });

  onProgress?.({
    phase: 'done',
    percent: 100,
    label: 'Ready for offline use!',
  });

  const snapshot = await inspectOfflineStatus(tracks);
  return {
    ...snapshot,
    cachedTracksCount: verifiedTracks,
  };
}
