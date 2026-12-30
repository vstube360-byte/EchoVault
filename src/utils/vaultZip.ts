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
const LYRIC_FILE_RE = /\.(ttml|lrc|yrc|srt|yaml|yml|txt|xml)$/i;

const MAX_ZIP_ENTRIES = 5000;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_SINGLE_LYRIC_BYTES = 2 * 1024 * 1024;
const MAX_SINGLE_AUDIO_BYTES = 350 * 1024 * 1024;
const CRC_SLICE_BYTES = 1024 * 1024; // 1 MB slices keep peak JS heap tiny on iPadOS

// Precompute IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

async function computeBlobCrc32(blob: Blob): Promise<number> {
  let crc = 0;
  const total = blob.size;
  for (let offset = 0; offset < total; offset += CRC_SLICE_BYTES) {
    const end = Math.min(total, offset + CRC_SLICE_BYTES);
    const buf = await blob.slice(offset, end).arrayBuffer();
    crc = crc32Update(crc, new Uint8Array(buf));
    if (total > CRC_SLICE_BYTES * 4) {
      await yieldToMain();
    }
  }
  return crc >>> 0;
}

function toDosTimeDate(ms: number): { time: number; date: number } {
  const d = new Date(ms || Date.now());
  const time =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((d.getSeconds() >> 1) & 0x1f);
  const date =
    (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    (d.getDate() & 0x1f);
  return { time, date };
}

interface StreamingZipEntryInput {
  path: string;
  data: Blob | Uint8Array;
  mtime?: number;
}

interface BuiltZipEntryMeta {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  dosTime: number;
  dosDate: number;
}

/**
 * Zero-copy PKZIP (STORE mode) builder backed natively by Blob parts.
 * Keeps IndexedDB Blobs out of JS heap so exporting large libraries on iPadOS
 * never triggers WebKit memory-limit crashes or page reloads.
 */
async function buildStreamingZipBlob(
  entries: StreamingZipEntryInput[],
  onEntryProgress?: (index: number, total: number, path: string) => void
): Promise<Blob> {
  const encoder = new TextEncoder();
  const blobParts: BlobPart[] = [];
  const cdMetas: BuiltZipEntryMeta[] = [];
  let cursor = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onEntryProgress?.(i + 1, entries.length, entry.path);

    const nameBytes = encoder.encode(entry.path);
    const { time: dosTime, date: dosDate } = toDosTimeDate(entry.mtime ?? Date.now());

    let size: number;
    let crc: number;
    let payloadPart: BlobPart;

    if (entry.data instanceof Uint8Array) {
      const bytes = entry.data;
      size = bytes.byteLength;
      crc = crc32Update(0, bytes);
      // Copy slice into a dedicated ArrayBuffer-backed view cleanly for TS BlobPart compatibility
      payloadPart = new Uint8Array(bytes);
    } else {
      size = entry.data.size;
      crc = await computeBlobCrc32(entry.data);
      payloadPart = entry.data;
    }

    const useZip64Entry = size > 0xffffffff || cursor > 0xffffffff;
    const extraLen = useZip64Entry ? 20 : 0;

    // Local File Header (30 bytes + filename + optional ZIP64 extra)
    const lfh = new ArrayBuffer(30 + nameBytes.length + extraLen);
    const lv = new DataView(lfh);
    const lu = new Uint8Array(lfh);

    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, useZip64Entry ? 45 : 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, useZip64Entry ? 0xffffffff : size, true);
    lv.setUint32(22, useZip64Entry ? 0xffffffff : size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, extraLen, true);
    lu.set(nameBytes, 30);

    if (useZip64Entry) {
      const eo = 30 + nameBytes.length;
      lv.setUint16(eo, 0x0001, true);
      lv.setUint16(eo + 2, 16, true);
      lv.setBigUint64(eo + 4, BigInt(size), true);
      lv.setBigUint64(eo + 12, BigInt(size), true);
    }

    const entryOffset = cursor;
    blobParts.push(lfh);
    blobParts.push(payloadPart);
    cursor += lfh.byteLength + size;

    cdMetas.push({
      nameBytes,
      crc,
      size,
      offset: entryOffset,
      dosTime,
      dosDate,
    });
  }

  const cdStartOffset = cursor;
  const cdParts: ArrayBuffer[] = [];
  let cdByteSize = 0;

  for (const meta of cdMetas) {
    const needZip64Size = meta.size > 0xffffffff;
    const needZip64Offset = meta.offset > 0xffffffff;
    const needZip64 = needZip64Size || needZip64Offset;
    const extraPayloadBytes =
      (needZip64Size ? 16 : 0) + (needZip64Offset ? 8 : 0);
    const extraLen = needZip64 ? 4 + extraPayloadBytes : 0;

    const cdh = new ArrayBuffer(46 + meta.nameBytes.length + extraLen);
    const cv = new DataView(cdh);
    const cu = new Uint8Array(cdh);

    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, needZip64 ? 45 : 20, true);
    cv.setUint16(6, needZip64 ? 45 : 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, meta.dosTime, true);
    cv.setUint16(14, meta.dosDate, true);
    cv.setUint32(16, meta.crc, true);
    cv.setUint32(20, needZip64Size ? 0xffffffff : meta.size, true);
    cv.setUint32(24, needZip64Size ? 0xffffffff : meta.size, true);
    cv.setUint16(28, meta.nameBytes.length, true);
    cv.setUint16(30, extraLen, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, needZip64Offset ? 0xffffffff : meta.offset, true);
    cu.set(meta.nameBytes, 46);

    if (needZip64) {
      let eo = 46 + meta.nameBytes.length;
      cv.setUint16(eo, 0x0001, true);
      cv.setUint16(eo + 2, extraPayloadBytes, true);
      eo += 4;
      if (needZip64Size) {
        cv.setBigUint64(eo, BigInt(meta.size), true);
        cv.setBigUint64(eo + 8, BigInt(meta.size), true);
        eo += 16;
      }
      if (needZip64Offset) {
        cv.setBigUint64(eo, BigInt(meta.offset), true);
      }
    }

    cdParts.push(cdh);
    cdByteSize += cdh.byteLength;
  }

  for (const part of cdParts) {
    blobParts.push(part);
  }

  const totalCount = cdMetas.length;
  const needZip64Eocd =
    totalCount >= 0xffff || cdByteSize > 0xffffffff || cdStartOffset > 0xffffffff;

  if (needZip64Eocd) {
    const zip64EocdOffset = cdStartOffset + cdByteSize;
    const z64 = new ArrayBuffer(56);
    const zv = new DataView(z64);
    zv.setUint32(0, 0x06064b50, true);
    zv.setBigUint64(4, BigInt(44), true);
    zv.setUint16(12, 45, true);
    zv.setUint16(14, 45, true);
    zv.setUint32(16, 0, true);
    zv.setUint32(20, 0, true);
    zv.setBigUint64(24, BigInt(totalCount), true);
    zv.setBigUint64(32, BigInt(totalCount), true);
    zv.setBigUint64(40, BigInt(cdByteSize), true);
    zv.setBigUint64(48, BigInt(cdStartOffset), true);
    blobParts.push(z64);

    const loc = new ArrayBuffer(20);
    const lv = new DataView(loc);
    lv.setUint32(0, 0x07064b50, true);
    lv.setUint32(4, 0, true);
    lv.setBigUint64(8, BigInt(zip64EocdOffset), true);
    lv.setUint32(16, 1, true);
    blobParts.push(loc);
  }

  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, totalCount >= 0xffff ? 0xffff : totalCount, true);
  ev.setUint16(10, totalCount >= 0xffff ? 0xffff : totalCount, true);
  ev.setUint32(12, cdByteSize > 0xffffffff ? 0xffffffff : cdByteSize, true);
  ev.setUint32(16, cdStartOffset > 0xffffffff ? 0xffffffff : cdStartOffset, true);
  ev.setUint16(20, 0, true);
  blobParts.push(eocd);

  return new Blob(blobParts, { type: 'application/zip' });
}

interface VaultZipManifestEntry {
  track: TrackRecord;
  audioEntry: string;
  lyricEntry?: string;
  artworkEntry?: string;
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
  zipBlob: Blob;
  autoTriggered: boolean;
}

export interface ImportVaultZipResult {
  importedTracks: number;
  skippedDuplicateTracks: number;
  importedLyrics: number;
  firstImportedTrackId: string | null;
}

export function isIOSOrIPadOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAppleTouchDevice =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isAppleTouchDevice;
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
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

function mimeFromImageExt(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

function decodeDataUrlToBytes(dataUrl: string): { bytes: Uint8Array; ext: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  try {
    const mime = match[1].toLowerCase();
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    return { bytes, ext };
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read artwork blob'));
    reader.readAsDataURL(blob);
  });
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

export function triggerAnchorBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
  }, 5000);
  // Keep blob URL valid long enough for iPadOS Safari's Download confirmation sheet
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 180_000);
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

  const encoder = new TextEncoder();
  const zipEntries: StreamingZipEntryInput[] = [];
  const usedSongNames = new Set<string>();
  const usedLyricNames = new Set<string>();
  const usedArtworkNames = new Set<string>();
  const manifestEntries: VaultZipManifestEntry[] = [];

  let exportedTracks = 0;
  let exportedLyrics = 0;

  for (let i = 0; i < activeTracks.length; i++) {
    const track = activeTracks[i];
    options.onProgress?.({
      phase: 'reading',
      current: i + 1,
      total: activeTracks.length,
      detail: `Preparing ${track.title}`,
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

    zipEntries.push({
      path: audioEntry,
      data: audioBlob,
      mtime: track.addedAt,
    });
    exportedTracks++;

    // Extract base64 artwork out of manifest JSON into dedicated artwork/* entries
    let artworkEntry: string | undefined;
    let manifestTrack: TrackRecord = track;
    if (track.artworkUrl?.startsWith('data:')) {
      const decodedArt = decodeDataUrlToBytes(track.artworkUrl);
      if (decodedArt) {
        let artBase = baseUnique;
        let aSuffix = 2;
        while (usedArtworkNames.has(`${artBase}.${decodedArt.ext}`.toLowerCase())) {
          artBase = `${baseUnique} (${aSuffix++})`;
        }
        const artName = `${artBase}.${decodedArt.ext}`;
        usedArtworkNames.add(artName.toLowerCase());
        artworkEntry = `artwork/${artName}`;
        zipEntries.push({
          path: artworkEntry,
          data: decodedArt.bytes,
          mtime: track.addedAt,
        });
        manifestTrack = { ...track, artworkUrl: undefined };
      }
    }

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

      zipEntries.push({
        path: lyricEntry,
        data: encoder.encode(lyricContent),
        mtime: lyric.updatedAt || track.addedAt,
      });
      exportedLyrics++;
    }

    manifestEntries.push({
      track: manifestTrack,
      audioEntry,
      lyricEntry,
      artworkEntry,
      lyric: lyric ? { ...lyric } : undefined,
    });

    if (i % 6 === 5) {
      await yieldToMain();
    }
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

  zipEntries.push({
    path: 'echovault-manifest.json',
    data: encoder.encode(JSON.stringify(manifest)),
    mtime: Date.now(),
  });

  const zipBlob = await buildStreamingZipBlob(zipEntries, (cur, total, path) => {
    const label = path.split('/').pop() || path;
    options.onProgress?.({
      phase: 'packing',
      current: cur,
      total,
      detail: `Packing ${cur}/${total}: ${label}`,
    });
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  const downloadName = `EchoVault-Library-${dateStamp}.zip`;

  // In iOS/iPadOS standalone Home Screen PWA mode, programmatic <a href="blob:..." download>
  // clicks can navigate & reload the app window. Instead we hand the Blob back to App.tsx so
  // it can trigger native Share ("Save to Files") safely on user tap without reloading.
  const standaloneIOS = isIOSOrIPadOS() && isStandalonePWA();
  let autoTriggered = false;

  if (!standaloneIOS) {
    triggerAnchorBlobDownload(zipBlob, downloadName);
    autoTriggered = true;
  }

  return {
    exportedTracks,
    exportedLyrics,
    fileName: downloadName,
    zipBlob,
    autoTriggered,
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

            const normArtworkPath = item.artworkEntry ? normalizeZipPath(item.artworkEntry) : null;
            if (normArtworkPath) handledPaths.add(normArtworkPath);

            onProgress?.({
              phase: 'importing',
              current: i + 1,
              total: totalManifest,
              detail: `Restoring ${item.track.title || normAudioPath}`,
            });

            const rawTrack = item.track;
            let resolvedArtworkUrl = rawTrack.artworkUrl;
            if (!resolvedArtworkUrl && normArtworkPath && safeEntries.has(normArtworkPath)) {
              try {
                const artRawBlob = await safeEntries.get(normArtworkPath)!.async('blob');
                const typedArt = new Blob([artRawBlob], { type: mimeFromImageExt(normArtworkPath) });
                resolvedArtworkUrl = await blobToDataUrl(typedArt);
              } catch {
                // Skip unreadable artwork entry cleanly
              }
            }

            const duplicate = knownTracks.find((t) => isSameTrack(t, rawTrack));
            let targetTrackId: string;

            if (duplicate) {
              targetTrackId = duplicate.id;
              skippedDuplicateTracks++;

              // Enrich missing artwork / favorite state cleanly without duplicating
              const shouldRestoreArt = !duplicate.artworkUrl && Boolean(resolvedArtworkUrl);
              const shouldRestoreFav = !duplicate.isFavorite && Boolean(rawTrack.isFavorite);
              if (shouldRestoreArt || shouldRestoreFav) {
                const updated: TrackRecord = {
                  ...duplicate,
                  artworkUrl: duplicate.artworkUrl || resolvedArtworkUrl,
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
                artworkUrl: resolvedArtworkUrl,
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
