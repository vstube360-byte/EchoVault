/**
 * Prepares a local audio Blob for fast AI lyric synchronization.
 * - If already a compact compressed format (MP3/M4A/OGG/WEBM) <= 9 MB, sends directly as base64.
 * - Otherwise downsamples cleanly to 12 kHz mono 16-bit PCM WAV so even large FLAC/WAV tracks
 *   upload rapidly and accurately for vocal forced-alignment.
 */
export async function prepareAudioForAiSync(
  blob: Blob,
  mimeType: string
): Promise<{ base64: string; mimeType: string }> {
  const lowerMime = (mimeType || blob.type || 'audio/wav').toLowerCase();
  const isCompactCompressed =
    (lowerMime.includes('mpeg') ||
      lowerMime.includes('mp3') ||
      lowerMime.includes('mp4') ||
      lowerMime.includes('m4a') ||
      lowerMime.includes('aac') ||
      lowerMime.includes('ogg') ||
      lowerMime.includes('opus') ||
      lowerMime.includes('webm')) &&
    blob.size <= 9 * 1024 * 1024;

  if (isCompactCompressed) {
    const base64 = await blobToBase64(blob);
    return { base64, mimeType: lowerMime };
  }

  // Downsample to mono 12kHz WAV for fast, reliable vocal sync
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    await ctx.close();

    const targetRate = 12000;
    const offlineLen = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, offlineLen, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();

    const wavBlob = encodeMonoWav(rendered.getChannelData(0), targetRate);
    const base64 = await blobToBase64(wavBlob);
    return { base64, mimeType: 'audio/wav' };
  } catch {
    // Fallback to original blob if AudioContext decoding fails
    if (blob.size > 15 * 1024 * 1024) {
      throw new Error('Audio file is too large to decode for AI sync (max 15 MB raw fallback).');
    }
    const base64 = await blobToBase64(blob);
    return { base64, mimeType: lowerMime };
  }
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to encode audio.'));
    reader.readAsDataURL(blob);
  });
}
