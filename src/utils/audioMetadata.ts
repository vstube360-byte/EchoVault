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

export async function optimizeArtworkBlob(blob: Blob): Promise<{ dataUrl: string; byteLength: number }> {
  const rawDataUrl = await blobToDataUrl(blob);
  if (typeof document === 'undefined' || blob.size <= 96 * 1024) {
    return { dataUrl: rawDataUrl, byteLength: blob.size };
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

function parseUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function parseFlacPictureBlock(bytes: Uint8Array): Promise<{ dataUrl: string; byteLength: number } | null> {
  if (bytes.length < 32) return null;
  let offset = 4; // skip picture type
  const mimeLen = parseUint32BE(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  offset += 4;
  if (offset + mimeLen + 4 > bytes.length) return null;
  const mime = readAscii(bytes, offset, mimeLen).toLowerCase();
  offset += mimeLen;

  const descLen = parseUint32BE(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  offset += 4 + descLen + 16; // skip description + width/height/depth/colors
  if (offset + 4 > bytes.length) return null;

  const dataLen = parseUint32BE(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  offset += 4;
  if (dataLen <= 0 || offset + dataLen > bytes.length) return null;

  const safeMime = mime && mime.startsWith('image/') ? mime : 'image/jpeg';
  const imgBytes = bytes.slice(offset, offset + dataLen);
  return optimizeArtworkBlob(new Blob([imgBytes], { type: safeMime }));
}

async function parseVorbisComments(bytes: Uint8Array, target: ParsedID3): Promise<void> {
  if (bytes.length < 8) return;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const vendorLen = parseUint32LE(bytes, 0);
  let offset = 4 + vendorLen;
  if (offset + 4 > bytes.length) return;
  const count = Math.min(512, parseUint32LE(bytes, offset));
  offset += 4;

  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.length) break;
    const len = parseUint32LE(bytes, offset);
    offset += 4;
    if (len <= 0 || offset + len > bytes.length) break;
    const entry = decoder.decode(bytes.subarray(offset, offset + len));
    offset += len;

    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx).trim().toUpperCase();
    const val = entry.slice(eqIdx + 1).trim();
    if (!val) continue;

    if (key === 'TITLE' && !target.title) target.title = val;
    else if (key === 'ARTIST' && !target.artist) target.artist = val;
    else if (key === 'ALBUM' && !target.album) target.album = val;
    else if (key === 'GENRE' && !target.genre) target.genre = val;
    else if ((key === 'DATE' || key === 'YEAR') && !target.year) {
      const y = parseInt(val.slice(0, 4), 10);
      if (!Number.isNaN(y) && y > 1900 && y < 2100) target.year = y;
    } else if (key === 'METADATA_BLOCK_PICTURE' && !target.artworkDataUrl) {
      const decoded = decodeBase64ToBytes(val);
      if (decoded) {
        const pic = await parseFlacPictureBlock(decoded);
        if (pic) {
          target.artworkDataUrl = pic.dataUrl;
          target.artworkBytes = pic.byteLength;
        }
      }
    }
  }
}

async function parseFlacTags(file: File): Promise<ParsedID3> {
  const result: ParsedID3 = {};
  const INITIAL_READ = 768 * 1024;
  const MAX_READ = 6 * 1024 * 1024;
  let bytes = new Uint8Array(await file.slice(0, Math.min(file.size, INITIAL_READ)).arrayBuffer());
  if (bytes.length < 8 || readAscii(bytes, 0, 4) !== 'fLaC') return result;

  let offset = 4;
  for (let guard = 0; guard < 128 && offset + 4 <= bytes.length; guard++) {
    const header = bytes[offset];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    const payloadStart = offset + 4;
    const payloadEnd = payloadStart + blockLen;

    if (payloadEnd > bytes.length && payloadEnd <= MAX_READ && file.size > bytes.length) {
      const readLen = Math.min(file.size, MAX_READ, Math.max(payloadEnd + 65536, bytes.length * 2));
      bytes = new Uint8Array(await file.slice(0, readLen).arrayBuffer());
    }
    if (payloadEnd > bytes.length) break;

    if (blockType === 4) {
      await parseVorbisComments(bytes.subarray(payloadStart, payloadEnd), result);
    } else if (blockType === 6 && !result.artworkDataUrl) {
      const pic = await parseFlacPictureBlock(bytes.subarray(payloadStart, payloadEnd));
      if (pic) {
        result.artworkDataUrl = pic.dataUrl;
        result.artworkBytes = pic.byteLength;
      }
    }

    offset = payloadEnd;
    if (isLast) break;
  }
  return result;
}

async function parseOggTags(file: File): Promise<ParsedID3> {
  const result: ParsedID3 = {};
  const MAX_READ = 2 * 1024 * 1024;
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, MAX_READ)).arrayBuffer());
  if (bytes.length < 28 || readAscii(bytes, 0, 4) !== 'OggS') return result;

  // Assemble logical packets for the first bitstream serial number
  let offset = 0;
  let targetSerial: number | null = null;
  let currentPacket: number[] = [];
  const packets: Uint8Array[] = [];

  for (let page = 0; page < 128 && offset + 27 <= bytes.length && packets.length < 4; page++) {
    if (readAscii(bytes, offset, 4) !== 'OggS') break;
    const serial = parseUint32LE(bytes, offset + 14);
    const segCount = bytes[offset + 26];
    const segStart = offset + 27;
    if (segStart + segCount > bytes.length) break;

    let bodySize = 0;
    for (let s = 0; s < segCount; s++) bodySize += bytes[segStart + s];
    let bodyPos = segStart + segCount;
    if (bodyPos + bodySize > bytes.length) break;

    if (targetSerial === null) targetSerial = serial;
    if (serial === targetSerial) {
      for (let s = 0; s < segCount; s++) {
        const lacing = bytes[segStart + s];
        for (let i = 0; i < lacing; i++) {
          currentPacket.push(bytes[bodyPos++]);
        }
        if (lacing < 255) {
          packets.push(new Uint8Array(currentPacket));
          currentPacket = [];
        }
      }
    }
    offset = segStart + segCount + bodySize;
  }

  for (const pkt of packets) {
    if (pkt.length > 7 && pkt[0] === 0x03 && readAscii(pkt, 1, 6) === 'vorbis') {
      await parseVorbisComments(pkt.subarray(7), result);
      break;
    }
    if (pkt.length > 8 && readAscii(pkt, 0, 8) === 'OpusTags') {
      await parseVorbisComments(pkt.subarray(8), result);
      break;
    }
  }
  return result;
}

function readMp4BoxSize(bytes: Uint8Array, offset: number, limit: number): { size: number; headerSize: number } | null {
  if (offset + 8 > limit) return null;
  const rawSize = parseUint32BE(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  if (rawSize === 1) {
    if (offset + 16 > limit) return null;
    const hi = parseUint32BE(bytes[offset + 8], bytes[offset + 9], bytes[offset + 10], bytes[offset + 11]);
    const lo = parseUint32BE(bytes[offset + 12], bytes[offset + 13], bytes[offset + 14], bytes[offset + 15]);
    const full = hi * 0x100000000 + lo;
    if (!Number.isSafeInteger(full) || full < 16) return null;
    return { size: full, headerSize: 16 };
  }
  if (rawSize === 0) return { size: limit - offset, headerSize: 8 };
  if (rawSize < 8) return null;
  return { size: rawSize, headerSize: 8 };
}

function findMp4Box(
  bytes: Uint8Array,
  start: number,
  end: number,
  targetType: string
): { start: number; end: number; headerSize: number } | null {
  let offset = start;
  while (offset + 8 <= end) {
    const info = readMp4BoxSize(bytes, offset, end);
    if (!info || offset + info.size > end) break;
    const type = readAscii(bytes, offset + 4, 4);
    if (type === targetType) {
      return { start: offset, end: offset + info.size, headerSize: info.headerSize };
    }
    offset += info.size;
  }
  return null;
}

async function parseMp4Tags(file: File): Promise<ParsedID3> {
  const result: ParsedID3 = {};
  const MAX_MOOV_BYTES = 8 * 1024 * 1024;
  // Walk top-level boxes using small header reads so moov at end of large M4A files still works
  let fileOffset = 0;
  let moovOffset = -1;
  let moovLength = 0;

  for (let guard = 0; guard < 64 && fileOffset + 8 <= file.size; guard++) {
    const hdr = new Uint8Array(await file.slice(fileOffset, Math.min(file.size, fileOffset + 16)).arrayBuffer());
    const info = readMp4BoxSize(hdr, 0, hdr.length);
    if (!info) break;
    const type = readAscii(hdr, 4, 4);
    if (guard === 0 && type !== 'ftyp') return result;
    if (type === 'moov') {
      moovOffset = fileOffset + info.headerSize;
      moovLength = Math.min(info.size - info.headerSize, MAX_MOOV_BYTES);
      break;
    }
    if (info.size === 0) break;
    fileOffset += info.size;
  }

  if (moovOffset < 0 || moovLength <= 0) return result;
  const moovBytes = new Uint8Array(
    await file.slice(moovOffset, Math.min(file.size, moovOffset + moovLength)).arrayBuffer()
  );

  const udta = findMp4Box(moovBytes, 0, moovBytes.length, 'udta');
  if (!udta) return result;
  const meta = findMp4Box(moovBytes, udta.start + udta.headerSize, udta.end, 'meta');
  if (!meta) return result;
  // MP4 meta box is a FullBox: 4 bytes version+flags before children
  const metaChildrenStart = meta.start + meta.headerSize + 4;
  if (metaChildrenStart >= meta.end) return result;
  const ilst = findMp4Box(moovBytes, metaChildrenStart, meta.end, 'ilst');
  if (!ilst) return result;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let offset = ilst.start + ilst.headerSize;
  while (offset + 8 <= ilst.end) {
    const itemInfo = readMp4BoxSize(moovBytes, offset, ilst.end);
    if (!itemInfo || offset + itemInfo.size > ilst.end) break;
    const atomBytes = moovBytes.subarray(offset + 4, offset + 8);
    const atomKey = String.fromCharCode(atomBytes[0], atomBytes[1], atomBytes[2], atomBytes[3]);
    const dataBox = findMp4Box(moovBytes, offset + itemInfo.headerSize, offset + itemInfo.size, 'data');

    if (dataBox && dataBox.end - dataBox.start >= dataBox.headerSize + 8) {
      const ds = dataBox.start + dataBox.headerSize;
      const typeFlag = parseUint32BE(moovBytes[ds], moovBytes[ds + 1], moovBytes[ds + 2], moovBytes[ds + 3]);
      const payload = moovBytes.subarray(ds + 8, dataBox.end);

      if (atomKey === '\u00a9nam' && !result.title && (typeFlag === 1 || typeFlag === 0)) {
        result.title = decoder.decode(payload).trim();
      } else if (atomKey === '\u00a9ART' && !result.artist && (typeFlag === 1 || typeFlag === 0)) {
        result.artist = decoder.decode(payload).trim();
      } else if (atomKey === '\u00a9alb' && !result.album && (typeFlag === 1 || typeFlag === 0)) {
        result.album = decoder.decode(payload).trim();
      } else if (atomKey === '\u00a9gen' && !result.genre && (typeFlag === 1 || typeFlag === 0)) {
        result.genre = decoder.decode(payload).trim();
      } else if (atomKey === '\u00a9day' && !result.year && (typeFlag === 1 || typeFlag === 0)) {
        const y = parseInt(decoder.decode(payload).trim().slice(0, 4), 10);
        if (!Number.isNaN(y) && y > 1900 && y < 2100) result.year = y;
      } else if (atomKey === 'covr' && !result.artworkDataUrl && payload.length > 16) {
        const mime = typeFlag === 14 ? 'image/png' : typeFlag === 27 ? 'image/bmp' : 'image/jpeg';
        const optimized = await optimizeArtworkBlob(new Blob([payload.slice()], { type: mime }));
        result.artworkDataUrl = optimized.dataUrl;
        result.artworkBytes = optimized.byteLength;
      }
    }
    offset += itemInfo.size;
  }

  return result;
}

async function parseAudioTags(file: File): Promise<ParsedID3> {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 12)).arrayBuffer());
  if (head.length >= 4) {
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
      return parseId3v2Tags(file);
    }
    const magic = readAscii(head, 0, 4);
    if (magic === 'fLaC') {
      return parseFlacTags(file);
    }
    if (magic === 'OggS') {
      return parseOggTags(file);
    }
    if (head.length >= 8 && readAscii(head, 4, 4) === 'ftyp') {
      return parseMp4Tags(file);
    }
  }
  return {};
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function parseFilenameFallback(fileName: string): { title: string; artist: string } {
  const base = fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/_/g, ' ')
    .replace(/^\d+\s*[-–—.]\s*/, '')
    .trim();
  // Match "Artist - Title"
  const dashSplit = base.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    const artist = dashSplit[0].trim();
    const title = dashSplit.slice(1).join(' - ').trim();
    if (artist && title) return { artist, title };
  }
  const cleanTitle = base.replace(/^\d+\s+/, '').trim() || 'Untitled Track';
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
    parseAudioTags(file).catch(() => ({} as ParsedID3)),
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
