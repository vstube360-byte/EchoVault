import { useCallback, useRef, useState } from 'react';
import type React from 'react';
import { LyricRecord, TrackRecord } from '../types/music';
import {
  exportAllSongsAndLyricsZip,
  importSongsAndLyricsZip,
  triggerAnchorBlobDownload,
} from '../utils/vaultZip';
import { PendingZipSave } from '../app/constants';

interface UseZipTransferOptions {
  activeTracks: TrackRecord[];
  currentTrack: TrackRecord | null;
  tracksRef: React.MutableRefObject<TrackRecord[]>;
  lyricsMapRef: React.MutableRefObject<Record<string, LyricRecord>>;
  isMountedRef: React.MutableRefObject<boolean>;
  setQueue: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setCurrentIndex: React.Dispatch<React.SetStateAction<number>>;
  refreshLibraryFromDb: () => Promise<TrackRecord[]>;
  showToast: (
    text: string,
    tone?: 'info' | 'error',
    action?: { label: string; onAction: () => void }
  ) => void;
}

export function useZipTransfer({
  activeTracks,
  currentTrack,
  tracksRef,
  lyricsMapRef,
  isMountedRef,
  setQueue,
  setCurrentIndex,
  refreshLibraryFromDb,
  showToast,
}: UseZipTransferOptions) {
  const [zipBusyLabel, setZipBusyLabel] = useState<string | null>(null);
  const [pendingZipSave, setPendingZipSave] = useState<PendingZipSave | null>(null);
  const zipBusyRef = useRef(false);

  const handleSavePendingZip = useCallback(
    async (payload: { blob: Blob; fileName: string }) => {
      const nav = window.navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === 'function' && typeof nav.canShare === 'function') {
        try {
          const zipFile = new File([payload.blob], payload.fileName, {
            type: 'application/zip',
          });
          if (nav.canShare({ files: [zipFile] })) {
            await nav.share({
              files: [zipFile],
              title: payload.fileName,
            });
            setPendingZipSave(null);
            showToast(`Saved ${payload.fileName}.`);
            return;
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
          // Fall through to anchor download if share isn't allowed
        }
      }
      triggerAnchorBlobDownload(payload.blob, payload.fileName);
      setPendingZipSave(null);
      showToast(`Downloading ${payload.fileName}...`);
    },
    [showToast]
  );

  const handleExportAllZip = useCallback(async () => {
    if (zipBusyRef.current) return;
    const exportable = activeTracks.filter((t) => !t.isSample);
    if (exportable.length === 0) {
      showToast('Import songs first before exporting a ZIP backup.', 'error');
      return;
    }

    zipBusyRef.current = true;
    setPendingZipSave(null);
    setZipBusyLabel(`Preparing ${exportable.length} songs...`);
    try {
      const result = await exportAllSongsAndLyricsZip({
        tracks: exportable,
        lyricsMap: lyricsMapRef.current,
        onProgress: (p) => {
          if (isMountedRef.current) {
            setZipBusyLabel(p.detail);
          }
        },
      });
      if (isMountedRef.current) {
        if (!result.autoTriggered) {
          setPendingZipSave({
            blob: result.zipBlob,
            fileName: result.fileName,
            exportedTracks: result.exportedTracks,
            exportedLyrics: result.exportedLyrics,
          });
          showToast(`ZIP backup ready (${result.fileName}) — tap Save to Files.`);
        } else {
          showToast(
            `Exported ${result.exportedTracks} ${result.exportedTracks === 1 ? 'song' : 'songs'} and ${result.exportedLyrics} ${result.exportedLyrics === 1 ? 'lyric file' : 'lyric files'} (${result.fileName}).`,
            'info',
            {
              label: 'Save Again',
              onAction: () => {
                void handleSavePendingZip({
                  blob: result.zipBlob,
                  fileName: result.fileName,
                });
              },
            }
          );
        }
      }
    } catch (err) {
      console.error('Export ZIP error:', err);
      if (isMountedRef.current) {
        showToast(
          err instanceof Error ? err.message : 'Could not export library ZIP archive.',
          'error'
        );
      }
    } finally {
      zipBusyRef.current = false;
      if (isMountedRef.current) {
        setZipBusyLabel(null);
      }
    }
  }, [activeTracks, handleSavePendingZip, isMountedRef, lyricsMapRef, showToast]);

  const handleImportZipFile = useCallback(
    async (file: File) => {
      if (zipBusyRef.current) return;
      if (!/\.zip$/i.test(file.name) && !file.type.includes('zip')) {
        showToast('Please select a valid .zip archive.', 'error');
        return;
      }

      zipBusyRef.current = true;
      setZipBusyLabel(`Opening ${file.name}...`);
      try {
        const result = await importSongsAndLyricsZip({
          file,
          existingTracks: tracksRef.current,
          existingLyricsMap: lyricsMapRef.current,
          onProgress: (p) => {
            if (isMountedRef.current) {
              setZipBusyLabel(p.detail);
            }
          },
        });

        const updatedTracks = await refreshLibraryFromDb();
        if (!currentTrack && updatedTracks.length > 0) {
          const firstIdx = result.firstImportedTrackId
            ? updatedTracks.findIndex((t) => t.id === result.firstImportedTrackId)
            : 0;
          setQueue(updatedTracks);
          setCurrentIndex(firstIdx >= 0 ? firstIdx : 0);
        }

        if (isMountedRef.current) {
          const parts: string[] = [];
          if (result.importedTracks > 0) {
            parts.push(
              `imported ${result.importedTracks} ${result.importedTracks === 1 ? 'song' : 'songs'}`
            );
          }
          if (result.importedLyrics > 0) {
            parts.push(
              `restored ${result.importedLyrics} ${result.importedLyrics === 1 ? 'lyric file' : 'lyric files'}`
            );
          }
          if (result.skippedDuplicateTracks > 0) {
            parts.push(
              `skipped ${result.skippedDuplicateTracks} duplicate ${result.skippedDuplicateTracks === 1 ? 'song' : 'songs'}`
            );
          }
          if (parts.length > 0) {
            const summary = parts.join(', ');
            showToast(`ZIP import complete: ${summary}.`);
          } else {
            showToast('No supported audio or lyric files found inside the ZIP archive.', 'error');
          }
        }
      } catch (err) {
        console.error('Import ZIP error:', err);
        if (isMountedRef.current) {
          showToast(
            err instanceof Error ? err.message : 'Could not import ZIP archive.',
            'error'
          );
        }
      } finally {
        zipBusyRef.current = false;
        if (isMountedRef.current) {
          setZipBusyLabel(null);
        }
      }
    },
    [
      currentTrack,
      isMountedRef,
      lyricsMapRef,
      refreshLibraryFromDb,
      setCurrentIndex,
      setQueue,
      showToast,
      tracksRef,
    ]
  );

  return {
    zipBusyLabel,
    pendingZipSave,
    setPendingZipSave,
    handleSavePendingZip,
    handleExportAllZip,
    handleImportZipFile,
  };
}
