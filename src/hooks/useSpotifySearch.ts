import { useCallback, useEffect, useRef, useState } from 'react';
import { saveLyric, saveTrackWithBlob } from '../db/vaultDb';
import { TrackRecord } from '../types/music';
import { createTrackFromFile } from '../utils/audioMetadata';
import { parseLyricsFile } from '../utils/lyricsParser';
import {
  downloadSpotifyTrackFile,
  isSpotifyOrYtmUrl,
  parseSpotdlSaveFile,
  resolveSpotifyUrl,
  searchSpotifyCatalog,
  SpotifyTrackItem,
} from '../utils/spotdlClient';

export type SpotifyDownloadState = 'idle' | 'downloading' | 'done' | 'error';

interface UseSpotifySearchOptions {
  searchQuery: string;
  isOnline: boolean;
  currentTrack: TrackRecord | null;
  setQueue: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setCurrentIndex: React.Dispatch<React.SetStateAction<number>>;
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (
    text: string,
    tone?: 'info' | 'error',
    action?: { label: string; onAction: () => void }
  ) => void;
}

export interface SpotifySearchState {
  results: SpotifyTrackItem[];
  resolvedTitle: string | null;
  resolvedKind: 'track' | 'album' | 'playlist' | 'artist' | 'search' | null;
  source: 'spotify' | 'ytmusic' | 'none' | null;
  isLoading: boolean;
  isUrlQuery: boolean;
  error: string | null;
  available: boolean;
  downloadStates: Record<string, SpotifyDownloadState>;
  isDownloadingAll: boolean;
  downloadTrack: (item: SpotifyTrackItem) => Promise<void>;
  downloadAll: (items: SpotifyTrackItem[]) => Promise<void>;
  importSpotdlFile: (file: File) => Promise<void>;
}

export function useSpotifySearch({
  searchQuery,
  isOnline,
  currentTrack,
  setQueue,
  setCurrentIndex,
  refreshLibraryFromDb,
  showToast,
}: UseSpotifySearchOptions): SpotifySearchState {
  const [results, setResults] = useState<SpotifyTrackItem[]>([]);
  const [resolvedTitle, setResolvedTitle] = useState<string | null>(null);
  const [resolvedKind, setResolvedKind] = useState<
    'track' | 'album' | 'playlist' | 'artist' | 'search' | null
  >(null);
  const [source, setSource] = useState<'spotify' | 'ytmusic' | 'none' | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [downloadStates, setDownloadStates] = useState<Record<string, SpotifyDownloadState>>({});
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;

  const trimmedQuery = searchQuery.trim();
  const isUrlQuery = isSpotifyOrYtmUrl(trimmedQuery);

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (!trimmedQuery || !isOnline || (!isUrlQuery && trimmedQuery.length < 2)) {
      setResults([]);
      setResolvedTitle(null);
      setResolvedKind(null);
      setSource(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsLoading(true);
    setError(null);

    const delayMs = isUrlQuery ? 80 : 450;
    const timer = window.setTimeout(async () => {
      try {
        if (isUrlQuery) {
          const res = await resolveSpotifyUrl(trimmedQuery, controller.signal);
          if (controller.signal.aborted) return;
          setAvailable(res.available);
          if (res.error) {
            setResults([]);
            setResolvedTitle(null);
            setResolvedKind(null);
            setError(res.error);
          } else {
            setResults(res.tracks);
            setResolvedTitle(res.name || null);
            setResolvedKind(res.kind || null);
            setSource(
              res.tracks[0]?.source === 'ytmusic' ? 'ytmusic' : res.tracks.length > 0 ? 'spotify' : 'none'
            );
          }
        } else {
          const res = await searchSpotifyCatalog(trimmedQuery, controller.signal, 10);
          if (controller.signal.aborted) return;
          setAvailable(res.available);
          if (res.error) {
            setResults([]);
            setError(res.available ? res.error : null);
          } else {
            setResults(res.tracks);
            setResolvedTitle(null);
            setResolvedKind('search');
            setSource(res.source ?? (res.tracks.length > 0 ? 'spotify' : 'none'));
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setResults([]);
        setError(err instanceof Error ? err.message : 'Online search failed.');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, isOnline, isUrlQuery]);

  const saveDownloadedItem = useCallback(
    async (item: SpotifyTrackItem, silent = false): Promise<TrackRecord> => {
      const { file, metadata } = await downloadSpotifyTrackFile(item, 'mp3');
      const parsedTrack = await createTrackFromFile(file);

      const finalTrack: TrackRecord = {
        ...parsedTrack,
        title: metadata.title || parsedTrack.title,
        artist: metadata.artist || parsedTrack.artist,
        album:
          parsedTrack.album && parsedTrack.album !== 'Local Imports'
            ? parsedTrack.album
            : metadata.album || parsedTrack.album,
        year: parsedTrack.year || metadata.year || undefined,
        genre: parsedTrack.genre || metadata.genres?.[0] || undefined,
        duration: parsedTrack.duration > 0 ? parsedTrack.duration : metadata.duration || 0,
      };

      await saveTrackWithBlob(finalTrack, file);

      if (metadata.lyrics && metadata.lyrics.trim()) {
        try {
          const ext = metadata.lyricsSynced ? 'lrc' : 'txt';
          const lyricRec = parseLyricsFile(
            metadata.lyrics,
            `${finalTrack.title}.${ext}`,
            finalTrack.id,
            finalTrack.duration
          );
          if (lyricRec.lines.length > 0) {
            await saveLyric({ ...lyricRec, source: 'spotDL' });
          }
        } catch {
          // Non-fatal: EchoVault's built-in lyrics lookup can still run.
        }
      }

      const loaded = await refreshLibraryFromDb();
      const activeLoaded = loaded.filter((t) => !t.deletedAt);
      if (!currentTrackRef.current && activeLoaded.length > 0) {
        setQueue(activeLoaded);
        setCurrentIndex(0);
      }

      if (!silent) {
        showToast(`Saved "${finalTrack.title}" to offline vault.`);
      }
      return finalTrack;
    },
    [refreshLibraryFromDb, setCurrentIndex, setQueue, showToast]
  );

  const downloadTrack = useCallback(
    async (item: SpotifyTrackItem) => {
      setDownloadStates((prev) => ({ ...prev, [item.id]: 'downloading' }));
      try {
        await saveDownloadedItem(item);
        setDownloadStates((prev) => ({ ...prev, [item.id]: 'done' }));
      } catch (err) {
        setDownloadStates((prev) => ({ ...prev, [item.id]: 'error' }));
        showToast(
          err instanceof Error ? err.message : `Could not download "${item.title}".`,
          'error'
        );
      }
    },
    [saveDownloadedItem, showToast]
  );

  const downloadAll = useCallback(
    async (items: SpotifyTrackItem[]) => {
      if (items.length === 0 || isDownloadingAll) return;
      setIsDownloadingAll(true);
      let okCount = 0;
      let failCount = 0;
      try {
        for (const item of items) {
          if (downloadStates[item.id] === 'done') continue;
          setDownloadStates((prev) => ({ ...prev, [item.id]: 'downloading' }));
          try {
            await saveDownloadedItem(item, true);
            setDownloadStates((prev) => ({ ...prev, [item.id]: 'done' }));
            okCount++;
          } catch {
            setDownloadStates((prev) => ({ ...prev, [item.id]: 'error' }));
            failCount++;
          }
        }
        if (okCount > 0) {
          showToast(
            `Saved ${okCount} ${okCount === 1 ? 'track' : 'tracks'} to offline vault${
              failCount > 0 ? ` (${failCount} failed)` : ''
            }.`
          );
        } else if (failCount > 0) {
          showToast(`Failed to download ${failCount} ${failCount === 1 ? 'track' : 'tracks'}.`, 'error');
        }
      } finally {
        setIsDownloadingAll(false);
      }
    },
    [downloadStates, isDownloadingAll, saveDownloadedItem, showToast]
  );

  const importSpotdlFile = useCallback(
    async (file: File) => {
      try {
        const items = await parseSpotdlSaveFile(file);
        if (items.length === 0) {
          showToast(`No tracks found in "${file.name}".`, 'error');
          return;
        }
        setResults(items);
        setResolvedTitle(file.name.replace(/\.spotdl$/i, ''));
        setResolvedKind('playlist');
        setSource('spotify');
        setError(null);
        showToast(`Loaded ${items.length} ${items.length === 1 ? 'track' : 'tracks'} from "${file.name}". Downloading...`);
        await downloadAll(items);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Could not read .spotdl file.',
          'error'
        );
      }
    },
    [downloadAll, showToast]
  );

  return {
    results,
    resolvedTitle,
    resolvedKind,
    source,
    isLoading,
    isUrlQuery,
    error,
    available,
    downloadStates,
    isDownloadingAll,
    downloadTrack,
    downloadAll,
    importSpotdlFile,
  };
}
