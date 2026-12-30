import { TrackRecord } from '../types/music';

const FALLBACK_PALETTE = [
  '#C88743',
  '#4D708E',
  '#8A6A4F',
  '#5A7569',
  '#7D5C6E',
  '#4F647B',
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function getExtensionFormat(fileName: string, mimeType: string): string {
  const ext = fileName.split('.').pop()?.toUpperCase();
  if (ext && ['MP3', 'WAV', 'M4A', 'OGG', 'FLAC', 'AAC', 'OPUS', 'WEBM', 'AIFF'].includes(ext)) {
    return ext;
  }
  if (mimeType.includes('mpeg')) return 'MP3';
  if (mimeType.includes('wav')) return 'WAV';
  if (mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac')) return 'M4A';
  if (mimeType.includes('ogg')) return 'OGG';
  if (mimeType.includes('flac')) return 'FLAC';
  return 'AUDIO';
}

function decodeTextFrame(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const content = bytes.subarray(1);
  try {
    if (encoding === 0) {
      return new TextDecoder('iso-8859-1').decode(content).replace(/\0/g, '').trim();
    }
    if (encoding === 1) {
      return new TextDecoder('utf-16').decode(content).replace(/\0/g, '').trim();
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(content).replace(/\0/g, '').trim();
    }
    return new TextDecoder('utf-8').decode(content).replace(/\0/g, '').trim();
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(content).replace(/\0/g, '').trim();
  }
}

function parseSynchsafeInt(b0: number, b1: number, b2: number, b3: number): number {
  return ((b0 & 0x7f) << 21) | ((b1 & 0x7f) << 14) | ((b2 & 0x7f) << 7) | (b3 & 0x7f);
}

function parseUint32BE(b0: number, b1: number, b2: number, b3: number): number {
  return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
}

interface ParsedID3 {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  artworkDataUrl?: string;
  artworkBytes?: number;
}

async function parseId3v2Tags(file: File): Promise<ParsedID3> {
  const result: ParsedID3 = {};
  const INITIAL_READ = 768 * 1024;
  const MAX_ID3_READ = 4 * 1024 * 1024;

  const firstSlice = file.slice(0, Math.min(file.size, INITIAL_READ));
  let buffer = await firstSlice.arrayBuffer();
  let bytes = new Uint8Array(buffer);

  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return result;
  }

  const version = bytes[3]; // 2 = ID3v2.2, 3 = ID3v2.3, 4 = ID3v2.4
  if (version !== 2 && version !== 3 && version !== 4) return result;

  const tagSize = parseSynchsafeInt(bytes[6], bytes[7], bytes[8], bytes[9]);
  const fullTagLength = 10 + tagSize;
  if (fullTagLength > bytes.length && file.size > bytes.length) {
    const expandedRead = Math.min(file.size, MAX_ID3_READ, fullTagLength);
    if (expandedRead > bytes.length) {
      buffer = await file.slice(0, expandedRead).arrayBuffer();
      bytes = new Uint8Array(buffer);
    }
  }

  const limit = Math.min(bytes.length, fullTagLength);
  let offset = 10;

  // Skip extended header if present (ID3v2.3 / v2.4)
  if (version !== 2 && (bytes[5] & 0x40) !== 0 && offset + 4 <= limit) {
    const extSize =
      version === 4
        ? parseSynchsafeInt(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
        : parseUint32BE(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    offset += extSize + (version === 3 ? 4 : 0);
  }

  if (version === 2) {
    while (offset + 6 <= limit) {
      const frameId = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2]);
      if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
      const frameSize = (bytes[offset + 3] << 16) | (bytes[offset + 4] << 8) | bytes[offset + 5];
      if (frameSize <= 0 || offset + 6 + frameSize > limit) break;
      const frameData = bytes.subarray(offset + 6, offset + 6 + frameSize);

      if (frameId === 'TT2') result.title = decodeTextFrame(frameData);
      else if (frameId === 'TP1') result.artist = decodeTextFrame(frameData);
      else if (frameId === 'TAL') result.album = decodeTextFrame(frameData);
      else if (frameId === 'TCO') result.genre = decodeTextFrame(frameData).replace(/^\(\d+\)/, '').trim();
      else if (frameId === 'TYE') {
        const y = parseInt(decodeTextFrame(frameData).slice(0, 4), 10);
        if (!Number.isNaN(y) && y > 1900 && y < 2100) result.year = y;
      } else if (frameId === 'PIC' && !result.artworkDataUrl && frameData.length > 10) {
        const encoding = frameData[0];
        const imgFmt = String.fromCharCode(frameData[1], frameData[2], frameData[3]).toUpperCase();
        const safeMime = imgFmt === 'PNG' ? 'image/png' : imgFmt === 'WEB' ? 'image/webp' : 'image/jpeg';
        let idx = 5; // encoding + 3-byte format + picture type
        if (encoding === 1 || encoding === 2) {
          while (idx + 1 < frameData.length && !(frameData[idx] === 0 && frameData[idx + 1] === 0)) {
            idx += 2;
          }
          idx += 2;
        } else {
          while (idx < frameData.length && frameData[idx] !== 0) {
            idx++;
          }
          idx += 1;
        }
        if (idx < frameData.length) {
          const imgBytes = frameData.subarray(idx);
          const optimized = await optimizeArtworkBlob(new Blob([imgBytes], { type: safeMime }));
          result.artworkDataUrl = optimized.dataUrl;
          result.artworkBytes = optimized.byteLength;
        }
      }

      offset += 6 + frameSize;
    }
    return result;
  }

  while (offset + 10 <= limit) {
    const frameId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize =
      version === 4
        ? parseSynchsafeInt(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7])
        : parseUint32BE(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);

    if (frameSize <= 0 || offset + 10 + frameSize > limit) break;
    const frameData = bytes.subarray(offset + 10, offset + 10 + frameSize);

    if (frameId === 'TIT2') result.title = decodeTextFrame(frameData);
    else if (frameId === 'TPE1') result.artist = decodeTextFrame(frameData);
    else if (frameId === 'TALB') result.album = decodeTextFrame(frameData);
    else if (frameId === 'TCON') result.genre = decodeTextFrame(frameData).replace(/^\(\d+\)/, '').trim();
    else if (frameId === 'TYER' || frameId === 'TDRC') {
      const y = parseInt(decodeTextFrame(frameData).slice(0, 4), 10);
      if (!Number.isNaN(y) && y > 1900 && y < 2100) result.year = y;
    } else if (frameId === 'APIC' && !result.artworkDataUrl && frameData.length > 16) {
      const encoding = frameData[0];
      let idx = 1;
      let mime = '';
      while (idx < frameData.length && frameData[idx] !== 0) {
        mime += String.fromCharCode(frameData[idx]);
        idx++;
      }
      idx += 2; // null terminator + picture type byte
      // Skip description (terminated by single 0x00 or double 0x00 for UTF-16)
      if (encoding === 1 || encoding === 2) {
        while (idx + 1 < frameData.length && !(frameData[idx] === 0 && frameData[idx + 1] === 0)) {
          idx += 2;
        }
        idx += 2;
      } else {
        while (idx < frameData.length && frameData[idx] !== 0) {
          idx++;
        }
        idx += 1;
      }
      if (idx < frameData.length) {
        const imgBytes = frameData.subarray(idx);
        const safeMime = mime && mime.startsWith('image/') ? mime : 'image/jpeg';
        const optimized = await optimizeArtworkBlob(new Blob([imgBytes], { type: safeMime }));
        result.artworkDataUrl = optimized.dataUrl;
        result.artworkBytes = optimized.byteLength;
      }
    }

    offset += 10 + frameSize;
  }

  return result;
}

const MAX_ARTWORK_DIM = 512;
const MAX_ARTWORK_BYTES = 200 * 1024;

async function optimizeArtworkBlob(blob: Blob): Promise<{ dataUrl: string; byteLength: number }> {
  const rawDataUrl = await blobToDataUrl(blob);
  if (typeof document === 'undefined' || blob.size <= MAX_ARTWORK_BYTES) {
    // Still check dimensions only when oversized or potentially huge
    if (blob.size <= 96 * 1024) {
      return { dataUrl: rawDataUrl, byteLength: blob.size };
    }
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Artwork decode failed'));
      el.src = rawDataUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return { dataUrl: rawDataUrl, byteLength: blob.size };
    if (w <= MAX_ARTWORK_DIM && h <= MAX_ARTWORK_DIM && blob.size <= MAX_ARTWORK_BYTES) {
      return { dataUrl: rawDataUrl, byteLength: blob.size };
    }
    const scale = Math.min(1, MAX_ARTWORK_DIM / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { dataUrl: rawDataUrl, byteLength: blob.size };
    ctx.drawImage(img, 0, 0, tw, th);
    const resizedUrl = canvas.toDataURL('image/jpeg', 0.82);
    const base64Len = resizedUrl.length - resizedUrl.indexOf(',') - 1;
    const approxBytes = Math.floor((base64Len * 3) / 4);
    if (approxBytes > 0 && approxBytes < blob.size) {
      return { dataUrl: resizedUrl, byteLength: approxBytes };
    }
    return { dataUrl: rawDataUrl, byteLength: blob.size };
  } catch {
    return { dataUrl: rawDataUrl, byteLength: blob.size };
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function parseFilenameFallback(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
  // Match "Artist - Title"
  const dashSplit = base.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    const artist = dashSplit[0].replace(/^\d+[\s.-]+/, '').trim();
    const title = dashSplit.slice(1).join(' - ').trim();
    if (artist && title) return { artist, title };
  }
  const cleanTitle = base.replace(/^\d+[\s.-]+/, '').trim() || 'Untitled Track';
  return { artist: 'Unknown Artist', title: cleanTitle };
}

export function extractAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    audio.preload = 'metadata';

    const cleanup = () => {
      URL.revokeObjectURL(url);
      audio.removeAttribute('src');
      audio.load();
    };

    const timeout = window.setTimeout(() => {
      cleanup();
      resolve(0);
    }, 5000);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve(dur);
    };

    audio.onerror = () => {
      window.clearTimeout(timeout);
      cleanup();
      resolve(0);
    };

    audio.src = url;
  });
}

export function extractDominantColorFromImage(imageUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          if (lum > 24 && lum < 230) {
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            count++;
          }
        }
        if (count === 0) {
          resolve(null);
          return;
        }
        const avgR = Math.round(r / count);
        const avgG = Math.round(g / count);
        const avgB = Math.round(b / count);
        const hex = `#${[avgR, avgG, avgB].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
        resolve(hex);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

export async function createTrackFromFile(file: File): Promise<TrackRecord> {
  const [id3, duration] = await Promise.all([
    parseId3v2Tags(file).catch(() => ({} as ParsedID3)),
    extractAudioDuration(file),
  ]);

  const fallback = parseFilenameFallback(file.name);
  const title = id3.title || fallback.title;
  const artist = id3.artist || fallback.artist;
  const album = id3.album || 'Local Imports';

  let dominantColor = FALLBACK_PALETTE[hashString(title + artist) % FALLBACK_PALETTE.length];
  if (id3.artworkDataUrl) {
    const sampled = await extractDominantColorFromImage(id3.artworkDataUrl);
    if (sampled) dominantColor = sampled;
  }

  return {
    id: `trk_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`}`,
    title,
    artist,
    album,
    genre: id3.genre,
    year: id3.year,
    duration,
    format: getExtensionFormat(file.name, file.type),
    mimeType: file.type || 'audio/mpeg',
    fileSize: file.size,
    fileName: file.name,
    artworkUrl: id3.artworkDataUrl,
    artworkBytes: id3.artworkBytes,
    dominantColor,
    addedAt: Date.now(),
    playCount: 0,
    isSample: false,
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
