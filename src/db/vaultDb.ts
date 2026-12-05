import {
  AudioBlobRecord,
  BeatAnimationTrack,
  LyricRecord,
  PlaylistRecord,
  SpotifyLikedTrack,
  StorageBreakdown,
  TrackRecord,
} from '../types/music';

const DB_NAME = 'echovault_offline_db';
const DB_VERSION = 3;

const STORE_TRACKS = 'tracks';
const STORE_AUDIO = 'audioBlobs';
const STORE_LYRICS = 'lyrics';
const STORE_PLAYLISTS = 'playlists';
const STORE_META = 'meta';
const STORE_SPOTIFY = 'spotifyLiked';
const STORE_BEAT_ANIMATIONS = 'beatAnimations';

let dbPromise: Promise<IDBDatabase> | null = null;

function openVaultDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TRACKS)) {
        const trackStore = db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
        trackStore.createIndex('addedAt', 'addedAt', { unique: false });
        trackStore.createIndex('artist', 'artist', { unique: false });
        trackStore.createIndex('album', 'album', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_LYRICS)) {
        db.createObjectStore(STORE_LYRICS, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_SPOTIFY)) {
        db.createObjectStore(STORE_SPOTIFY, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BEAT_ANIMATIONS)) {
        db.createObjectStore(STORE_BEAT_ANIMATIONS, { keyPath: 'trackId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => IDBRequest<T> | Promise<T>
): Promise<T> {
  return openVaultDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue: T;

        try {
          const out = executor(tx);
          if (out instanceof Promise) {
            out
              .then((val) => {
                resultValue = val;
              })
              .catch(reject);
          } else {
            out.onsuccess = () => {
              resultValue = out.result;
            };
            out.onerror = () => reject(out.error);
          }
        } catch (err) {
          reject(err);
          return;
        }

        tx.oncomplete = () => resolve(resultValue);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      })
  );
}

export async function getMetaFlag(key: string): Promise<string | boolean | number | null> {
  const rec = await runTx<{ key: string; value: string | boolean | number } | undefined>(
    [STORE_META],
    'readonly',
    (tx) => tx.objectStore(STORE_META).get(key)
  );
  return rec ? rec.value : null;
}

export async function setMetaFlag(key: string, value: string | boolean | number): Promise<void> {
  await runTx([STORE_META], 'readwrite', (tx) => tx.objectStore(STORE_META).put({ key, value }));
}

export async function getAllTracks(): Promise<TrackRecord[]> {
  return runTx<TrackRecord[]>([STORE_TRACKS], 'readonly', (tx) =>
    tx.objectStore(STORE_TRACKS).getAll()
  );
}

export async function saveTrackWithBlob(track: TrackRecord, blob: Blob): Promise<void> {
  const blobRecord: AudioBlobRecord = {
    id: track.id,
    blob,
    size: blob.size,
  };
  await runTx([STORE_TRACKS, STORE_AUDIO], 'readwrite', (tx) => {
    tx.objectStore(STORE_TRACKS).put(track);
    return tx.objectStore(STORE_AUDIO).put(blobRecord);
  });
}

export async function updateTrack(track: TrackRecord): Promise<void> {
  await runTx([STORE_TRACKS], 'readwrite', (tx) => tx.objectStore(STORE_TRACKS).put(track));
}

export async function getAudioBlob(trackId: string): Promise<Blob | null> {
  const rec = await runTx<AudioBlobRecord | undefined>([STORE_AUDIO], 'readonly', (tx) =>
    tx.objectStore(STORE_AUDIO).get(trackId)
  );
  return rec?.blob ?? null;
}

export async function deleteTrack(trackId: string): Promise<void> {
  await runTx(
    [STORE_TRACKS, STORE_AUDIO, STORE_LYRICS, STORE_PLAYLISTS, STORE_BEAT_ANIMATIONS],
    'readwrite',
    (tx) => {
      tx.objectStore(STORE_TRACKS).delete(trackId);
      tx.objectStore(STORE_AUDIO).delete(trackId);
      tx.objectStore(STORE_LYRICS).delete(trackId);
      tx.objectStore(STORE_BEAT_ANIMATIONS).delete(trackId);

      const playlistStore = tx.objectStore(STORE_PLAYLISTS);
    const req = playlistStore.getAll();
    req.onsuccess = () => {
      const playlists = (req.result as PlaylistRecord[]) || [];
      for (const pl of playlists) {
        if (pl.trackIds.includes(trackId)) {
          playlistStore.put({
            ...pl,
            trackIds: pl.trackIds.filter((id) => id !== trackId),
            updatedAt: Date.now(),
          });
        }
      }
    };
    return req;
  });
}

export async function softDeleteTrack(trackId: string): Promise<void> {
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.get(trackId);
    req.onsuccess = () => {
      const existing = req.result as TrackRecord | undefined;
      if (existing) {
        store.put({ ...existing, deletedAt: Date.now() });
      }
    };
    return req;
  });
}

export async function restoreTrack(trackId: string): Promise<void> {
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.get(trackId);
    req.onsuccess = () => {
      const existing = req.result as TrackRecord | undefined;
      if (existing) {
        const { deletedAt: _removed, ...restored } = existing;
        store.put(restored);
      }
    };
    return req;
  });
}

export async function restoreAllTrashedTracks(): Promise<number> {
  let restoredCount = 0;
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.getAll();
    req.onsuccess = () => {
      const all = (req.result as TrackRecord[]) || [];
      for (const item of all) {
        if (item.deletedAt) {
          const { deletedAt: _removed, ...restored } = item;
          store.put(restored);
          restoredCount++;
        }
      }
    };
    return req;
  });
  return restoredCount;
}

export async function emptyRecycleBin(): Promise<number> {
  const allTracks = await getAllTracks();
  const trashed = allTracks.filter((t) => Boolean(t.deletedAt));
  for (const t of trashed) {
    await deleteTrack(t.id);
  }
  return trashed.length;
}

export async function getAllLyrics(): Promise<LyricRecord[]> {
  return runTx<LyricRecord[]>([STORE_LYRICS], 'readonly', (tx) =>
    tx.objectStore(STORE_LYRICS).getAll()
  );
}

export async function saveLyric(lyric: LyricRecord): Promise<void> {
  await runTx([STORE_LYRICS], 'readwrite', (tx) => tx.objectStore(STORE_LYRICS).put(lyric));
}

export async function deleteLyric(trackId: string): Promise<void> {
  await runTx([STORE_LYRICS], 'readwrite', (tx) => tx.objectStore(STORE_LYRICS).delete(trackId));
}

export async function getAllBeatAnimationIds(): Promise<string[]> {
  return runTx<IDBValidKey[]>([STORE_BEAT_ANIMATIONS], 'readonly', (tx) =>
    tx.objectStore(STORE_BEAT_ANIMATIONS).getAllKeys()
  ).then((keys) => keys.map(String));
}

export async function getBeatAnimation(trackId: string): Promise<BeatAnimationTrack | null> {
  return runTx<BeatAnimationTrack | undefined>([STORE_BEAT_ANIMATIONS], 'readonly', (tx) =>
    tx.objectStore(STORE_BEAT_ANIMATIONS).get(trackId)
  ).then((res) => res ?? null);
}

export async function saveBeatAnimation(anim: BeatAnimationTrack): Promise<void> {
  await runTx([STORE_BEAT_ANIMATIONS], 'readwrite', (tx) =>
    tx.objectStore(STORE_BEAT_ANIMATIONS).put(anim)
  );
}

export async function deleteBeatAnimation(trackId: string): Promise<void> {
  await runTx([STORE_BEAT_ANIMATIONS], 'readwrite', (tx) =>
    tx.objectStore(STORE_BEAT_ANIMATIONS).delete(trackId)
  );
}

export async function getAllPlaylists(): Promise<PlaylistRecord[]> {
  return runTx<PlaylistRecord[]>([STORE_PLAYLISTS], 'readonly', (tx) =>
    tx.objectStore(STORE_PLAYLISTS).getAll()
  );
}

export async function savePlaylist(playlist: PlaylistRecord): Promise<void> {
  await runTx([STORE_PLAYLISTS], 'readwrite', (tx) => tx.objectStore(STORE_PLAYLISTS).put(playlist));
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  await runTx([STORE_PLAYLISTS], 'readwrite', (tx) =>
    tx.objectStore(STORE_PLAYLISTS).delete(playlistId)
  );
}

export async function getAllSpotifyLikedTracks(): Promise<SpotifyLikedTrack[]> {
  return runTx<SpotifyLikedTrack[]>([STORE_SPOTIFY], 'readonly', (tx) =>
    tx.objectStore(STORE_SPOTIFY).getAll()
  );
}

export async function replaceSpotifyLikedTracks(tracks: SpotifyLikedTrack[]): Promise<void> {
  await runTx([STORE_SPOTIFY], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_SPOTIFY);
    const clearReq = store.clear();
    clearReq.onsuccess = () => {
      for (const item of tracks) {
        store.put(item);
      }
    };
    return clearReq;
  });
}

export async function clearSpotifyLikedTracks(): Promise<void> {
  await runTx([STORE_SPOTIFY], 'readwrite', (tx) => tx.objectStore(STORE_SPOTIFY).clear());
}

const PREBUILT_DEMO_TRACK_IDS = new Set([
  'demo_amber_solstice',
  'demo_midnight_tram',
  'demo_glass_harbor',
  'demo_velvet_oscillator',
]);

const PREBUILT_DEMO_PLAYLIST_IDS = new Set([
  'pl_late_night_acoustics',
  'pl_studio_mastering',
]);

/**
 * Removes any pre-built demo songs and starter playlists from IndexedDB
 * without affecting user-imported tracks, playlists, or Spotify lists.
 */
export async function purgePrebuiltDemoLibrary(): Promise<void> {
  const alreadyPurged = await getMetaFlag('prebuilt_purged_v1');
  if (alreadyPurged) return;

  const [tracks, playlists] = await Promise.all([getAllTracks(), getAllPlaylists()]);

  for (const t of tracks) {
    if (t.isSample || PREBUILT_DEMO_TRACK_IDS.has(t.id)) {
      await deleteTrack(t.id);
    }
  }

  for (const pl of playlists) {
    if (PREBUILT_DEMO_PLAYLIST_IDS.has(pl.id)) {
      await deletePlaylist(pl.id);
    }
  }

  await setMetaFlag('prebuilt_purged_v1', true);
}

export async function clearAllVaultData(): Promise<void> {
  await runTx(
    [STORE_TRACKS, STORE_AUDIO, STORE_LYRICS, STORE_PLAYLISTS, STORE_BEAT_ANIMATIONS],
    'readwrite',
    (tx) => {
      tx.objectStore(STORE_TRACKS).clear();
      tx.objectStore(STORE_AUDIO).clear();
      tx.objectStore(STORE_LYRICS).clear();
      tx.objectStore(STORE_PLAYLISTS).clear();
      return tx.objectStore(STORE_BEAT_ANIMATIONS).clear();
    }
  );
}

export async function getStorageBreakdown(): Promise<StorageBreakdown> {
  const [tracks, lyrics, playlists] = await Promise.all([
    getAllTracks(),
    getAllLyrics(),
    getAllPlaylists(),
  ]);

  let audioBytes = 0;
  let artworkBytes = 0;
  for (const t of tracks) {
    audioBytes += t.fileSize || 0;
    artworkBytes += t.artworkBytes || 0;
  }

  let lyricsBytes = 0;
  for (const l of lyrics) {
    lyricsBytes += l.rawSize || new Blob([JSON.stringify(l.lines)]).size;
  }

  const metadataBytes =
    new Blob([JSON.stringify(tracks.map((t) => ({ ...t, artworkUrl: undefined })))]).size +
    new Blob([JSON.stringify(playlists)]).size;

  let browserUsage: number | undefined;
  let browserQuota: number | undefined;
  let persisted: boolean | undefined;

  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        browserUsage = est.usage;
        browserQuota = est.quota;
      }
      if (navigator.storage.persisted) {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      // StorageManager may be restricted in some contexts
    }
  }

  return {
    audioBytes,
    artworkBytes,
    lyricsBytes,
    metadataBytes,
    totalVaultBytes: audioBytes + artworkBytes + lyricsBytes + metadataBytes,
    trackCount: tracks.filter((t) => !t.deletedAt).length,
    lyricCount: lyrics.length,
    playlistCount: playlists.length,
    browserUsage,
    browserQuota,
    persisted,
  };
}
