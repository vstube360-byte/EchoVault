import JSZip from 'jszip';
import { getAudioBlob, saveLyric, saveTrackWithBlob, updateTrack } from '../db/vaultDb';
import { LyricRecord, TrackRecord } from '../types/music';
import { createTrackFromFile } from './audioMetadata';
import {
  exportLyricsToLrc,
  exportLyricsToSrt,
  exportLyricsToTtml,
  exportLyricsToTxt,
  matchLyricToTrack,
  parseLyricsFile,
} from './lyricsParser';
import { enrichLyricRomanization } from './romanize';

const AUDIO_FILE_RE = /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i;
const LYRIC_FILE_RE = /\.(ttml|lrc|yrc|srt|txt|xml)$/i;

const MAX_ZIP_ENTRIES = 5000;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_SINGLE_LYRIC_BYTES = 2 * 1024 * 1024;
const MAX_SINGLE_AUDIO_BYTES = 350 * 1024 * 1024;

interface VaultZipManifestEntry {
  track: TrackRecord;
  audioEntry: string;
  lyricEntry?: string;
  lyric?: LyricRecord;
}

interface VaultZipManifest {
  format: 'echovault-backup';
  version: 1;
  exportedAt: number;
  tracks: VaultZipManifestEntry[];
}

export interface ZipTransferProgress {
  phase: 'reading' | 'packing' | 'importing';
  current: number;
  total: number;
  detail: string;
}

export interface ExportVaultZipResult {
  exportedTracks: number;
  exportedLyrics: number;
  fileName: string;
}

export interface ImportVaultZipResult {
  importedTracks: number;
  skippedDuplicateTracks: number;
  importedLyrics: number;
  firstImportedTrackId: string | null;
}

function sanitizeZipFilename(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function normalizeZipPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return null;
  if (parts[0] === '__MACOSX') return null;
  const leaf = parts[parts.length - 1];
  if (leaf.startsWith('._')) return null;
  return parts.join('/');
}

function stripExt(name: string): string {
  const leaf = name.split('/').pop() || name;
  return leaf.replace(/\.[^/.]+$/, '').trim().toLowerCase();
}

function mimeFromAudioName(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

function syncModeRank(mode: LyricRecord['syncMode'] | undefined): number {
  if (mode === 'word') return 3;
  if (mode === 'line') return 2;
  if (mode === 'plain') return 1;
  return 0;
}

function isSameTrack(a: TrackRecord, b: TrackRecord): boolean {
  if (a.id === b.id) return true;
  if (
    a.fileName &&
    b.fileName &&
    a.fileName.toLowerCase() === b.fileName.toLowerCase() &&
    a.fileSize > 0 &&
    a.fileSize === b.fileSize
  ) {
    return true;
  }
  const sameMeta =
    a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
    a.artist.trim().toLowerCase() === b.artist.trim().toLowerCase() &&
    Math.abs((a.duration || 0) - (b.duration || 0)) <= 2;
  return sameMeta && a.fileSize === b.fileSize;
}

export async function exportAllSongsAndLyricsZip(options: {
  tracks: TrackRecord[];
  lyricsMap: Record<string, LyricRecord>;
  onProgress?: (progress: ZipTransferProgress) => void;
}): Promise<ExportVaultZipResult> {
  const activeTracks = options.tracks.filter((t) => !t.deletedAt && !t.isSample);
  if (activeTracks.length === 0) {
    throw new Error('No stored songs available to export.');
  }

  const zip = new JSZip();
  const usedSongNames = new Set<string>();
  const usedLyricNames = new Set<string>();
  const manifestEntries: VaultZipManifestEntry[] = [];

  let exportedTracks = 0;
  let exportedLyrics = 0;

  for (let i = 0; i < activeTracks.length; i++) {
    const track = activeTracks[i];
    options.onProgress?.({
      phase: 'reading',
      current: i + 1,
      total: activeTracks.length,
      detail: `Packing ${track.title}`,
    });

    const audioBlob = await getAudioBlob(track.id);
    if (!audioBlob) continue;

    const ext =
      (track.format || track.fileName.split('.').pop() || 'mp3')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'mp3';

    const baseRaw = sanitizeZipFilename(
      track.artist && !/^unknown(\s+artist)?$/i.test(track.artist)
        ? `${track.artist} - ${track.title}`
        : track.title || track.fileName.replace(/\.[^/.]+$/, ''),
      `track_${i + 1}`
    );

    let baseUnique = baseRaw;
    let suffix = 2;
    while (usedSongNames.has(`${baseUnique}.${ext}`.toLowerCase())) {
      baseUnique = `${baseRaw} (${suffix++})`;
    }
    const songFileName = `${baseUnique}.${ext}`;
    usedSongNames.add(songFileName.toLowerCase());
    const audioEntry = `songs/${songFileName}`;

    // Store audio uncompressed for blazing fast export on iPadOS
    zip.file(audioEntry, audioBlob, { compression: 'STORE' });
    exportedTracks++;

    const lyric = options.lyricsMap[track.id];
    let lyricEntry: string | undefined;
    if (lyric && lyric.lines && lyric.lines.length > 0) {
      let lyricExt = 'lrc';
      let lyricContent = '';
      if (lyric.format === 'ttml') {
        lyricExt = 'ttml';
        lyricContent = exportLyricsToTtml(lyric, track);
      } else if (lyric.format === 'srt') {
        lyricExt = 'srt';
        lyricContent = exportLyricsToSrt(lyric);
      } else if (lyric.format === 'txt') {
        lyricExt = 'txt';
        lyricContent = exportLyricsToTxt(lyric);
      } else {
        lyricExt = 'lrc';
        lyricContent = exportLyricsToLrc(lyric, track);
      }

      let lyricBase = baseUnique;
      let lSuffix = 2;
      while (usedLyricNames.has(`${lyricBase}.${lyricExt}`.toLowerCase())) {
        lyricBase = `${baseUnique} (${lSuffix++})`;
      }
      const lyricFileName = `${lyricBase}.${lyricExt}`;
      usedLyricNames.add(lyricFileName.toLowerCase());
      lyricEntry = `lyrics/${lyricFileName}`;

      zip.file(lyricEntry, lyricContent, {
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      exportedLyrics++;
    }

    manifestEntries.push({
      track,
      audioEntry,
      lyricEntry,
      lyric: lyric ? { ...lyric } : undefined,
    });
  }

  if (exportedTracks === 0) {
    throw new Error('Could not read audio blobs from offline storage.');
  }

  const manifest: VaultZipManifest = {
    format: 'echovault-backup',
    version: 1,
    exportedAt: Date.now(),
    tracks: manifestEntries,
  };

  zip.file('echovault-manifest.json', JSON.stringify(manifest), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  options.onProgress?.({
    phase: 'packing',
    current: exportedTracks,
    total: exportedTracks,
    detail: 'Finalizing ZIP archive...',
  });

  const zipBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'STORE',
      streamFiles: true,
    },
    (meta) => {
      options.onProgress?.({
        phase: 'packing',
        current: Math.min(exportedTracks, Math.round((meta.percent / 100) * exportedTracks)),
        total: exportedTracks,
        detail: `Building ZIP (${Math.round(meta.percent)}%)...`,
      });
    }
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  const downloadName = `EchoVault-Library-${dateStamp}.zip`;

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    exportedTracks,
    exportedLyrics,
    fileName: downloadName,
  };
}

export async function importSongsAndLyricsZip(options: {
  file: File;
  existingTracks: TrackRecord[];
  existingLyricsMap: Record<string, LyricRecord>;
  onProgress?: (progress: ZipTransferProgress) => void;
}): Promise<ImportVaultZipResult> {
  const { file, existingTracks, existingLyricsMap, onProgress } = options;

  onProgress?.({
    phase: 'reading',
    current: 0,
    total: 1,
    detail: `Opening ${file.name}...`,
  });

  const zip = await JSZip.loadAsync(file);
  const safeEntries = new Map<string, JSZip.JSZipObject>();

  let entryCount = 0;
  zip.forEach((rawPath, entry) => {
    if (entry.dir) return;
    entryCount++;
    if (entryCount > MAX_ZIP_ENTRIES) {
      throw new Error(`Archive contains more than ${MAX_ZIP_ENTRIES} files.`);
    }
    const norm = normalizeZipPath(rawPath);
    if (norm) {
      safeEntries.set(norm, entry);
    }
  });

  if (safeEntries.size === 0) {
    throw new Error('The ZIP archive is empty or contains no readable files.');
  }

  let importedTracks = 0;
  let skippedDuplicateTracks = 0;
  let importedLyrics = 0;
  let firstImportedTrackId: string | null = null;

  const knownTracks: TrackRecord[] = existingTracks.filter((t) => !t.deletedAt && !t.isSample);
  const workingLyricsMap: Record<string, LyricRecord> = { ...existingLyricsMap };
  const handledPaths = new Set<string>();

  // 1. Try EchoVault backup manifest first (lossless metadata, artwork, favorites, word timings)
  const manifestObj = safeEntries.get('echovault-manifest.json');
  if (manifestObj) {
    handledPaths.add('echovault-manifest.json');
    try {
      const manifestRaw = await manifestObj.async('string');
      if (manifestRaw.length <= MAX_MANIFEST_BYTES) {
        const parsed = JSON.parse(manifestRaw) as Partial<VaultZipManifest>;
        if (
          parsed &&
          parsed.format === 'echovault-backup' &&
          Array.isArray(parsed.tracks)
        ) {
          const totalManifest = parsed.tracks.length;
          for (let i = 0; i < totalManifest; i++) {
            const item = parsed.tracks[i];
            if (!item || !item.track || typeof item.audioEntry !== 'string') continue;

            const normAudioPath = normalizeZipPath(item.audioEntry);
            if (!normAudioPath) continue;
            const audioZipEntry = safeEntries.get(normAudioPath);
            if (!audioZipEntry) continue;
            handledPaths.add(normAudioPath);

            const normLyricPath = item.lyricEntry ? normalizeZipPath(item.lyricEntry) : null;
            if (normLyricPath) handledPaths.add(normLyricPath);

            onProgress?.({
              phase: 'importing',
              current: i + 1,
              total: totalManifest,
              detail: `Restoring ${item.track.title || normAudioPath}`,
            });

            const rawTrack = item.track;
            const duplicate = knownTracks.find((t) => isSameTrack(t, rawTrack));
            let targetTrackId: string;

            if (duplicate) {
              targetTrackId = duplicate.id;
              skippedDuplicateTracks++;

              // Enrich missing artwork / favorite state cleanly without duplicating
              const shouldRestoreArt = !duplicate.artworkUrl && Boolean(rawTrack.artworkUrl);
              const shouldRestoreFav = !duplicate.isFavorite && Boolean(rawTrack.isFavorite);
              if (shouldRestoreArt || shouldRestoreFav) {
                const updated: TrackRecord = {
                  ...duplicate,
                  artworkUrl: duplicate.artworkUrl || rawTrack.artworkUrl,
                  artworkBytes: duplicate.artworkBytes || rawTrack.artworkBytes,
                  isFavorite: duplicate.isFavorite || rawTrack.isFavorite,
                };
                await updateTrack(updated);
              }
            } else {
              const audioBlob = await audioZipEntry.async('blob');
              if (audioBlob.size === 0 || audioBlob.size > MAX_SINGLE_AUDIO_BYTES) {
                continue;
              }
              const typedBlob = audioBlob.type
                ? audioBlob
                : new Blob([audioBlob], {
                    type: rawTrack.mimeType || mimeFromAudioName(rawTrack.fileName || normAudioPath),
                  });

              const finalId =
                rawTrack.id && !knownTracks.some((t) => t.id === rawTrack.id)
                  ? rawTrack.id
                  : `trk_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`}`;

              const restoredTrack: TrackRecord = {
                ...rawTrack,
                id: finalId,
                fileSize: typedBlob.size,
                addedAt: rawTrack.addedAt || Date.now(),
                isSample: false,
                deletedAt: undefined,
              };

              await saveTrackWithBlob(restoredTrack, typedBlob);
              knownTracks.push(restoredTrack);
              importedTracks++;
              targetTrackId = finalId;
              if (!firstImportedTrackId) firstImportedTrackId = finalId;
            }

            // Restore or upgrade lyric record
            const existingLyric = workingLyricsMap[targetTrackId];
            let candidateLyric: LyricRecord | null = null;

            if (
              item.lyric &&
              Array.isArray(item.lyric.lines) &&
              item.lyric.lines.length > 0
            ) {
              candidateLyric = {
                ...item.lyric,
                trackId: targetTrackId,
              };
            } else if (normLyricPath && safeEntries.has(normLyricPath)) {
              const lyricEntry = safeEntries.get(normLyricPath)!;
              const lyricText = await lyricEntry.async('string');
              if (lyricText.length > 0 && lyricText.length <= MAX_SINGLE_LYRIC_BYTES) {
                const leafName = normLyricPath.split('/').pop() || `${rawTrack.title}.lrc`;
                candidateLyric = parseLyricsFile(
                  lyricText,
                  leafName,
                  targetTrackId,
                  rawTrack.duration || 180
                );
              }
            }

            if (candidateLyric && candidateLyric.lines.length > 0) {
              const shouldSaveLyric =
                !existingLyric ||
                syncModeRank(candidateLyric.syncMode) > syncModeRank(existingLyric.syncMode);
              if (shouldSaveLyric) {
                const enriched = await enrichLyricRomanization(candidateLyric);
                await saveLyric(enriched);
                workingLyricsMap[targetTrackId] = enriched;
                importedLyrics++;
              }
            }
          }
        }
      }
    } catch {
      // Fall through cleanly to generic audio + lyric matching if manifest was unreadable
    }
  }

  // 2. Import any remaining audio files (works for generic ZIPs of songs + lyrics too)
  const remainingAudioEntries: Array<[string, JSZip.JSZipObject]> = [];
  const remainingLyricEntries: Array<[string, JSZip.JSZipObject]> = [];

  for (const [path, entry] of safeEntries.entries()) {
    if (handledPaths.has(path)) continue;
    if (AUDIO_FILE_RE.test(path)) {
      remainingAudioEntries.push([path, entry]);
    } else if (LYRIC_FILE_RE.test(path)) {
      remainingLyricEntries.push([path, entry]);
    }
  }

  const audioBaseToTrack = new Map<string, TrackRecord>();

  for (let i = 0; i < remainingAudioEntries.length; i++) {
    const [path, entry] = remainingAudioEntries[i];
    const leafName = path.split('/').pop() || `track_${i + 1}.mp3`;
    onProgress?.({
      phase: 'importing',
      current: i + 1,
      total: remainingAudioEntries.length + remainingLyricEntries.length,
      detail: `Importing ${leafName}`,
    });

    const blob = await entry.async('blob');
    if (blob.size === 0 || blob.size > MAX_SINGLE_AUDIO_BYTES) continue;

    const audioFile = new File([blob], leafName, {
      type: mimeFromAudioName(leafName),
    });

    const existingDup = knownTracks.find(
      (t) =>
        t.fileName.toLowerCase() === leafName.toLowerCase() &&
        Math.abs(t.fileSize - audioFile.size) <= 16
    );

    if (existingDup) {
      skippedDuplicateTracks++;
      audioBaseToTrack.set(stripExt(path), existingDup);
      continue;
    }

    const track = await createTrackFromFile(audioFile);
    await saveTrackWithBlob(track, audioFile);
    knownTracks.push(track);
    audioBaseToTrack.set(stripExt(path), track);
    importedTracks++;
    if (!firstImportedTrackId) firstImportedTrackId = track.id;
  }

  // 3. Match any remaining lyric files to newly imported or existing tracks
  for (let i = 0; i < remainingLyricEntries.length; i++) {
    const [path, entry] = remainingLyricEntries[i];
    const leafName = path.split('/').pop() || 'lyrics.lrc';

    onProgress?.({
      phase: 'importing',
      current: remainingAudioEntries.length + i + 1,
      total: remainingAudioEntries.length + remainingLyricEntries.length,
      detail: `Matching ${leafName}`,
    });

    try {
      const rawText = await entry.async('string');
      if (!rawText || rawText.length > MAX_SINGLE_LYRIC_BYTES) continue;

      const probe = parseLyricsFile(rawText, leafName, '__probe__', 180);
      if (!probe.lines || probe.lines.length === 0) continue;

      const baseMatch = audioBaseToTrack.get(stripExt(path)) ?? null;
      const targetTrack =
        baseMatch || matchLyricToTrack(leafName, probe.metadata, knownTracks);

      if (!targetTrack) continue;

      const finalLyric = parseLyricsFile(
        rawText,
        leafName,
        targetTrack.id,
        targetTrack.duration || 180
      );
      const existingLyric = workingLyricsMap[targetTrack.id];
      if (!existingLyric || syncModeRank(finalLyric.syncMode) > syncModeRank(existingLyric.syncMode)) {
        const enriched = await enrichLyricRomanization(finalLyric);
        await saveLyric(enriched);
        workingLyricsMap[targetTrack.id] = enriched;
        importedLyrics++;
      }
    } catch {
      // Skip malformed individual lyric entries gracefully
    }
  }

  return {
    importedTracks,
    skippedDuplicateTracks,
    importedLyrics,
    firstImportedTrackId,
  };
}
