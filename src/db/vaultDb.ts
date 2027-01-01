import {
  AudioBlobRecord,
  BeatAnimationTrack,
  LyricRecord,
  PlaylistRecord,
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
const STORE_SPOTIFY = 'spotifyLiked'; // kept in onupgradeneeded only for migration compatibility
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

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another open tab'));
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function runTx<T = void>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => IDBRequest<T> | Promise<T> | void
): Promise<T> {
  return openVaultDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue = undefined as T;

        try {
          const out = executor(tx);
          if (out instanceof Promise) {
            out
              .then((val) => {
                resultValue = val;
              })
              .catch(reject);
          } else if (out) {
            out.addEventListener('success', () => {
              resultValue = out.result;
            });
            out.addEventListener('error', () => {
              reject(out.error ?? new Error('IndexedDB request failed'));
            });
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

export async function deleteMetaFlag(key: string): Promise<void> {
  await runTx([STORE_META], 'readwrite', (tx) => tx.objectStore(STORE_META).delete(key));
}

export async function getCachedMetaJson<T>(key: string): Promise<T | null> {
  const rec = await runTx<{ key: string; value: string } | undefined>(
    [STORE_META],
    'readonly',
    (tx) => tx.objectStore(STORE_META).get(key)
  );
  if (!rec || typeof rec.value !== 'string') return null;
  try {
    return JSON.parse(rec.value) as T;
  } catch {
    return null;
  }
}

export async function setCachedMetaJson<T>(key: string, data: T): Promise<void> {
  const value = JSON.stringify(data);
  await runTx([STORE_META], 'readwrite', (tx) =>
    tx.objectStore(STORE_META).put({ key, value })
  );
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
    tx.objectStore(STORE_AUDIO).put(blobRecord);
  });
}

export async function updateTrack(track: TrackRecord): Promise<void> {
  await runTx([STORE_TRACKS], 'readwrite', (tx) => tx.objectStore(STORE_TRACKS).put(track));
}

/**
 * Updates a track only if it still exists in IndexedDB (prevents background lookups
 * from accidentally resurrecting a permanently deleted song or clearing deletedAt).
 */
export async function updateTrackIfExists(track: TrackRecord): Promise<boolean> {
  let updated = false;
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.get(track.id);
    req.addEventListener('success', () => {
      const existing = req.result as TrackRecord | undefined;
      if (!existing || existing.deletedAt) return;
      store.put({
        ...existing,
        ...track,
      });
      updated = true;
    });
  });
  return updated;
}

export async function getAudioBlob(trackId: string): Promise<Blob | null> {
  const rec = await runTx<AudioBlobRecord | undefined>([STORE_AUDIO], 'readonly', (tx) =>
    tx.objectStore(STORE_AUDIO).get(trackId)
  );
  return rec?.blob ?? null;
}

export async function getAllAudioBlobIds(): Promise<Set<string>> {
  const keys = await runTx<IDBValidKey[]>([STORE_AUDIO], 'readonly', (tx) =>
    tx.objectStore(STORE_AUDIO).getAllKeys()
  );
  return new Set(keys.map(String));
}

export async function deleteTrack(trackId: string): Promise<void> {
  await runTx(
    [STORE_TRACKS, STORE_AUDIO, STORE_LYRICS, STORE_BEAT_ANIMATIONS, STORE_PLAYLISTS, STORE_META],
    'readwrite',
    (tx) => {
      tx.objectStore(STORE_TRACKS).delete(trackId);
      tx.objectStore(STORE_AUDIO).delete(trackId);
      tx.objectStore(STORE_LYRICS).delete(trackId);
      tx.objectStore(STORE_BEAT_ANIMATIONS).delete(trackId);
      tx.objectStore(STORE_META).delete(`track_canvas_v1::${trackId}`);

      // Remove deleted track from any custom playlists
      const playlistStore = tx.objectStore(STORE_PLAYLISTS);
      const req = playlistStore.getAll();
      req.addEventListener('success', () => {
        const all = (req.result as PlaylistRecord[]) || [];
        for (const pl of all) {
          if (pl.trackIds.includes(trackId)) {
            playlistStore.put({
              ...pl,
              trackIds: pl.trackIds.filter((id) => id !== trackId),
              updatedAt: Date.now(),
            });
          }
        }
      });
    }
  );
}

export async function softDeleteTrack(trackId: string): Promise<boolean> {
  let updated = false;
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.get(trackId);
    req.addEventListener('success', () => {
      const existing = req.result as TrackRecord | undefined;
      if (existing) {
        store.put({ ...existing, deletedAt: Date.now() });
        updated = true;
      }
    });
  });
  return updated;
}

export async function restoreTrack(trackId: string): Promise<boolean> {
  let restoredAny = false;
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.get(trackId);
    req.addEventListener('success', () => {
      const existing = req.result as TrackRecord | undefined;
      if (existing) {
        const { deletedAt: _removed, ...restored } = existing;
        store.put(restored);
        restoredAny = true;
      }
    });
  });
  return restoredAny;
}

export async function restoreAllTrashedTracks(): Promise<number> {
  let restoredCount = 0;
  await runTx([STORE_TRACKS], 'readwrite', (tx) => {
    const store = tx.objectStore(STORE_TRACKS);
    const req = store.getAll();
    req.addEventListener('success', () => {
      const all = (req.result as TrackRecord[]) || [];
      for (const item of all) {
        if (item.deletedAt) {
          const { deletedAt: _removed, ...restored } = item;
          store.put(restored);
          restoredCount++;
        }
      }
    });
  });
  return restoredCount;
}

export async function emptyRecycleBin(): Promise<string[]> {
  const deletedIds: string[] = [];
  await runTx(
    [STORE_TRACKS, STORE_AUDIO, STORE_LYRICS, STORE_BEAT_ANIMATIONS, STORE_PLAYLISTS, STORE_META],
    'readwrite',
    (tx) => {
      const trackStore = tx.objectStore(STORE_TRACKS);
      const audioStore = tx.objectStore(STORE_AUDIO);
      const lyricStore = tx.objectStore(STORE_LYRICS);
      const beatStore = tx.objectStore(STORE_BEAT_ANIMATIONS);
      const playlistStore = tx.objectStore(STORE_PLAYLISTS);
      const metaStore = tx.objectStore(STORE_META);

      const req = trackStore.getAll();
      req.addEventListener('success', () => {
        const all = (req.result as TrackRecord[]) || [];
        const trashedSet = new Set<string>();
        for (const item of all) {
          if (item.deletedAt) {
            trackStore.delete(item.id);
            audioStore.delete(item.id);
            lyricStore.delete(item.id);
            beatStore.delete(item.id);
            metaStore.delete(`track_canvas_v1::${item.id}`);
            deletedIds.push(item.id);
            trashedSet.add(item.id);
          }
        }
        if (trashedSet.size > 0) {
          const plReq = playlistStore.getAll();
          plReq.addEventListener('success', () => {
            const pls = (plReq.result as PlaylistRecord[]) || [];
            for (const pl of pls) {
              const filtered = pl.trackIds.filter((id) => !trashedSet.has(id));
              if (filtered.length !== pl.trackIds.length) {
                playlistStore.put({ ...pl, trackIds: filtered, updatedAt: Date.now() });
              }
            }
          });
        }
      });
    }
  );
  return deletedIds;
}

export async function getAllLyrics(): Promise<LyricRecord[]> {
  return runTx<LyricRecord[]>([STORE_LYRICS], 'readonly', (tx) =>
    tx.objectStore(STORE_LYRICS).getAll()
  );
}

export async function saveLyric(lyric: LyricRecord): Promise<void> {
  await runTx([STORE_LYRICS], 'readwrite', (tx) => tx.objectStore(STORE_LYRICS).put(lyric));
}

export async function saveLyricIfTrackExists(lyric: LyricRecord): Promise<boolean> {
  let saved = false;
  await runTx([STORE_TRACKS, STORE_LYRICS], 'readwrite', (tx) => {
    const req = tx.objectStore(STORE_TRACKS).get(lyric.trackId);
    req.addEventListener('success', () => {
      const existing = req.result as TrackRecord | undefined;
      if (!existing || existing.deletedAt) return;
      tx.objectStore(STORE_LYRICS).put(lyric);
      saved = true;
    });
  });
  return saved;
}

export async function deleteLyric(trackId: string): Promise<void> {
  await runTx([STORE_LYRICS], 'readwrite', (tx) => tx.objectStore(STORE_LYRICS).delete(trackId));
}

export async function clearAllLyrics(): Promise<void> {
  await runTx([STORE_LYRICS], 'readwrite', (tx) => tx.objectStore(STORE_LYRICS).clear());
}

export async function getAllPlaylists(): Promise<PlaylistRecord[]> {
  const list = await runTx<PlaylistRecord[]>([STORE_PLAYLISTS], 'readonly', (tx) =>
    tx.objectStore(STORE_PLAYLISTS).getAll()
  );
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function savePlaylist(playlist: PlaylistRecord): Promise<void> {
  await runTx([STORE_PLAYLISTS], 'readwrite', (tx) =>
    tx.objectStore(STORE_PLAYLISTS).put(playlist)
  );
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  await runTx([STORE_PLAYLISTS], 'readwrite', (tx) =>
    tx.objectStore(STORE_PLAYLISTS).delete(playlistId)
  );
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

export async function saveBeatAnimationIfTrackExists(anim: BeatAnimationTrack): Promise<boolean> {
  let saved = false;
  await runTx([STORE_TRACKS, STORE_BEAT_ANIMATIONS], 'readwrite', (tx) => {
    const req = tx.objectStore(STORE_TRACKS).get(anim.trackId);
    req.addEventListener('success', () => {
      const existing = req.result as TrackRecord | undefined;
      if (!existing || existing.deletedAt) return;
      tx.objectStore(STORE_BEAT_ANIMATIONS).put(anim);
      saved = true;
    });
  });
  return saved;
}

export async function deleteBeatAnimation(trackId: string): Promise<void> {
  await runTx([STORE_BEAT_ANIMATIONS], 'readwrite', (tx) =>
    tx.objectStore(STORE_BEAT_ANIMATIONS).delete(trackId)
  );
}

const PREBUILT_DEMO_TRACK_IDS = new Set([
  'demo_amber_solstice',
  'demo_midnight_tram',
  'demo_glass_harbor',
  'demo_velvet_oscillator',
]);

/**
 * Removes any pre-built demo songs from IndexedDB
 * without affecting user-imported tracks or playlists.
 */
export async function purgePrebuiltDemoLibrary(): Promise<void> {
  const alreadyPurged = await getMetaFlag('prebuilt_purged_v1');
  if (alreadyPurged) return;

  const tracks = await getAllTracks();

  for (const t of tracks) {
    if (t.isSample || PREBUILT_DEMO_TRACK_IDS.has(t.id)) {
      await deleteTrack(t.id);
    }
  }

  await setMetaFlag('prebuilt_purged_v1', true);
}

export async function clearAllVaultData(): Promise<void> {
  await runTx(
    [STORE_TRACKS, STORE_AUDIO, STORE_LYRICS, STORE_PLAYLISTS, STORE_BEAT_ANIMATIONS, STORE_META],
    'readwrite',
    (tx) => {
      tx.objectStore(STORE_TRACKS).clear();
      tx.objectStore(STORE_AUDIO).clear();
      tx.objectStore(STORE_LYRICS).clear();
      tx.objectStore(STORE_PLAYLISTS).clear();
      tx.objectStore(STORE_BEAT_ANIMATIONS).clear();
      const metaStore = tx.objectStore(STORE_META);
      const req = metaStore.getAllKeys();
      req.addEventListener('success', () => {
        const keys = (req.result as IDBValidKey[]) || [];
        for (const key of keys) {
          if (typeof key === 'string' && key.startsWith('track_canvas_v1::')) {
            metaStore.delete(key);
          }
        }
      });
    }
  );
}

export async function getStorageBreakdown(): Promise<StorageBreakdown> {
  const [tracks, lyrics, beatAnimations, metaRecords] = await Promise.all([
    getAllTracks(),
    getAllLyrics(),
    runTx<BeatAnimationTrack[]>([STORE_BEAT_ANIMATIONS], 'readonly', (tx) =>
      tx.objectStore(STORE_BEAT_ANIMATIONS).getAll()
    ).catch(() => [] as BeatAnimationTrack[]),
    runTx<Array<{ key: string; value: unknown }>>([STORE_META], 'readonly', (tx) =>
      tx.objectStore(STORE_META).getAll()
    ).catch(() => [] as Array<{ key: string; value: unknown }>),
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

  let beatAnimationBytes = 0;
  for (const anim of beatAnimations) {
    beatAnimationBytes += anim.data?.byteLength || 0;
  }

  let cacheBytes = 0;
  const encoder = new TextEncoder();
  for (const rec of metaRecords) {
    if (typeof rec?.key === 'string' && rec.key.startsWith('lyric_candidates_v1::') && typeof rec.value === 'string') {
      cacheBytes += encoder.encode(rec.value).byteLength;
    }
  }

  const metadataBytes =
    new Blob([JSON.stringify(tracks.map((t) => ({ ...t, artworkUrl: undefined })))]).size +
    beatAnimationBytes +
    cacheBytes;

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

  const activeTrackIds = new Set(tracks.filter((t) => !t.deletedAt).map((t) => t.id));

  return {
    audioBytes,
    artworkBytes,
    lyricsBytes,
    metadataBytes,
    totalVaultBytes: audioBytes + artworkBytes + lyricsBytes + metadataBytes,
    trackCount: activeTrackIds.size,
    lyricCount: lyrics.filter((l) => activeTrackIds.has(l.trackId)).length,
    browserUsage,
    browserQuota,
    persisted,
  };
}
