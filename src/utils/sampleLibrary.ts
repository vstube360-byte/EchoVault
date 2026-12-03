import { LyricRecord, PlaylistRecord, TrackRecord } from '../types/music';
import { parseLyricsFile } from './lyricsParser';
import {
  getAllTracks,
  getMetaFlag,
  saveLyric,
  savePlaylist,
  saveTrackWithBlob,
  setMetaFlag,
} from '../db/vaultDb';

// Pre-generated editorial cover art paths (bundled & precached offline)
export const SAMPLE_COVERS = {
  amberSolstice: '/src/assets/images/cover_amber_solstice_1796307755923.jpg',
  midnightTram: '/src/assets/images/cover_midnight_tram_1796307753915.jpg',
  glassHarbor: '/src/assets/images/cover_glass_harbor_1796307754905.jpg',
  velvetOscillator: '/src/assets/images/cover_velvet_oscillator_1796307758339.jpg',
};

interface SynthSpec {
  durationSec: number;
  bpm: number;
  chords: number[][]; // frequencies in Hz
  melody: number[];   // frequencies in Hz (0 = rest)
  bass: number[];     // frequencies in Hz
  brightness: number; // 0..1
  pulseStyle: 'ambient' | 'groove' | 'nocturne' | 'analog';
}

/**
 * Synthesizes a genuinely musical, warm stereo 16-bit PCM WAV Blob offline
 * so EchoVault ships with real playable audio tracks immediately on first visit.
 */
function synthesizeMusicalWavBlob(spec: SynthSpec): Blob {
  const sampleRate = 22050;
  const numChannels = 2;
  const numSamples = Math.floor(sampleRate * spec.durationSec);
  const dataSize = numSamples * numChannels * 2;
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
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const beatDur = 60 / spec.bpm;
  const barDur = beatDur * 4;
  const stepDur = beatDur / 2;

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;

    // Master fade in/out envelope
    const fadeIn = Math.min(1, t / 1.4);
    const fadeOut = Math.min(1, (spec.durationSec - t) / 2.2);
    const masterEnv = Math.max(0, Math.min(fadeIn, fadeOut));

    const barIdx = Math.floor(t / barDur) % spec.chords.length;
    const barPos = (t % barDur) / barDur;
    const chord = spec.chords[barIdx];

    // Warm electric piano / pad chord bed with gentle attack and shimmer
    const chordEnv = Math.min(1, barPos * 7) * Math.exp(-barPos * (spec.pulseStyle === 'ambient' ? 0.65 : 1.15));
    let left = 0;
    let right = 0;

    for (let n = 0; n < chord.length; n++) {
      const freq = chord[n];
      const detune = (n % 2 === 0 ? 1 : -1) * 0.0022;
      const pan = 0.35 + (n / Math.max(1, chord.length - 1)) * 0.3;
      const fm = Math.sin(2 * Math.PI * freq * 2 * t) * (0.22 * spec.brightness * Math.exp(-barPos * 3.5));
      const voice =
        (Math.sin(2 * Math.PI * freq * (1 + detune) * t + fm) * 0.7 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.14 * spec.brightness) *
        chordEnv *
        (0.2 / Math.sqrt(chord.length));
      left += voice * (1 - pan * 0.35);
      right += voice * (0.65 + pan * 0.35);
    }

    // Sub-bass foundation
    const bassFreq = spec.bass[barIdx % spec.bass.length];
    const bassPulse =
      spec.pulseStyle === 'groove' || spec.pulseStyle === 'analog'
        ? 0.55 + 0.45 * Math.exp(-((t % beatDur) / beatDur) * 4.2)
        : 0.8 + 0.2 * Math.sin(2 * Math.PI * 0.25 * t);
    const bassWave =
      (Math.sin(2 * Math.PI * bassFreq * t) * 0.8 + Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.18) *
      0.22 *
      bassPulse;
    left += bassWave;
    right += bassWave;

    // Expressive plucked / bell arpeggio melody
    const stepIdx = Math.floor(t / stepDur) % spec.melody.length;
    const stepPos = (t % stepDur) / stepDur;
    const melFreq = spec.melody[stepIdx];
    if (melFreq > 0) {
      const melEnv = Math.min(1, stepPos * 40) * Math.exp(-stepPos * (spec.pulseStyle === 'nocturne' ? 2.4 : 3.6));
      const bellHarm = Math.sin(2 * Math.PI * melFreq * 3 * t) * 0.18 * Math.exp(-stepPos * 7);
      const melSig = (Math.sin(2 * Math.PI * melFreq * t) + bellHarm) * melEnv * 0.16;
      const stereoSweep = 0.5 + 0.3 * Math.sin(stepIdx * 0.9);
      left += melSig * (1 - stereoSweep * 0.45);
      right += melSig * (0.55 + stereoSweep * 0.45);
    }

    // Soft rhythmic pulse (warm kick + brushed pulse for groove/analog)
    if (spec.pulseStyle === 'groove' || spec.pulseStyle === 'analog') {
      const beatPos = t % beatDur;
      if (beatPos < 0.14) {
        const kickFreq = 110 * Math.exp(-beatPos * 28) + 42;
        const kick = Math.sin(2 * Math.PI * kickFreq * beatPos) * Math.exp(-beatPos * 18) * 0.22;
        left += kick;
        right += kick;
      }
      const offBeat = (t + beatDur * 0.5) % beatDur;
      if (offBeat < 0.045) {
        // Deterministic soft brush noise
        const pseudoNoise = Math.sin(i * 12.9898) * 43758.5453;
        const nVal = (pseudoNoise - Math.floor(pseudoNoise)) * 2 - 1;
        const hat = nVal * Math.exp(-offBeat * 80) * 0.045;
        left += hat * 0.8;
        right += hat * 1.1;
      }
    }

    // Soft tape saturation limiter
    const lSample = Math.tanh(left * masterEnv * 1.25);
    const rSample = Math.tanh(right * masterEnv * 1.25);

    view.setInt16(offset, Math.max(-1, Math.min(1, lSample)) * 32767, true);
    view.setInt16(offset + 2, Math.max(-1, Math.min(1, rSample)) * 32767, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

// Sample TTML with word-level timestamps
const SAMPLE_TTML_AMBER_SOLSTICE = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xml:lang="en">
  <head>
    <metadata>
      <ttm:title xmlns:ttm="http://www.w3.org/ns/ttml#metadata">Amber Solstice</ttm:title>
      <ttm:agent xmlns:ttm="http://www.w3.org/ns/ttml#metadata">Kaelen Voss</ttm:agent>
    </metadata>
  </head>
  <body>
    <div>
      <p begin="00:00:01.000" end="00:00:05.800">
        <span begin="00:00:01.000" end="00:00:01.850">Golden</span>
        <span begin="00:00:01.850" end="00:00:02.600">arches</span>
        <span begin="00:00:02.600" end="00:00:03.300">hold</span>
        <span begin="00:00:03.300" end="00:00:03.900">the</span>
        <span begin="00:00:03.900" end="00:00:04.700">quiet</span>
        <span begin="00:00:04.700" end="00:00:05.800">sun</span>
      </p>
      <p begin="00:00:06.100" end="00:00:11.200">
        <span begin="00:00:06.100" end="00:00:06.950">Shadows</span>
        <span begin="00:00:06.950" end="00:00:07.800">lengthen</span>
        <span begin="00:00:07.800" end="00:00:08.550">where</span>
        <span begin="00:00:08.550" end="00:00:09.100">the</span>
        <span begin="00:00:09.100" end="00:00:09.900">still</span>
        <span begin="00:00:09.900" end="00:00:10.550">waters</span>
        <span begin="00:00:10.550" end="00:00:11.200">run</span>
      </p>
      <p begin="00:00:11.800" end="00:00:17.200">
        <span begin="00:00:11.800" end="00:00:12.600">Warm</span>
        <span begin="00:00:12.600" end="00:00:13.450">stone</span>
        <span begin="00:00:13.450" end="00:00:14.400">breathing</span>
        <span begin="00:00:14.400" end="00:00:15.100">out</span>
        <span begin="00:00:15.100" end="00:00:15.800">the</span>
        <span begin="00:00:15.800" end="00:00:17.200">afternoon</span>
      </p>
      <p begin="00:00:17.800" end="00:00:23.000">
        <span begin="00:00:17.800" end="00:00:18.600">Every</span>
        <span begin="00:00:18.600" end="00:00:19.500">echo</span>
        <span begin="00:00:19.500" end="00:00:20.450">settles</span>
        <span begin="00:00:20.450" end="00:00:21.250">into</span>
        <span begin="00:00:21.250" end="00:00:23.000">amber</span>
      </p>
      <p begin="00:00:23.500" end="00:00:29.500">
        <span begin="00:00:23.500" end="00:00:24.400">Stored</span>
        <span begin="00:00:24.400" end="00:00:25.100">in</span>
        <span begin="00:00:25.100" end="00:00:26.000">silence</span>
        <span begin="00:00:26.000" end="00:00:27.100">past</span>
        <span begin="00:00:27.100" end="00:00:27.900">the</span>
        <span begin="00:00:27.900" end="00:00:29.500">solstice</span>
      </p>
    </div>
  </body>
</tt>`;

// Sample Enhanced LRC with inline word timestamps
const SAMPLE_ELRC_MIDNIGHT_TRAM = `[ti:Midnight Tram 28]
[ar:Sora & Linden]
[al:Rain on Avenida]
[00:01.20]<00:01.20>Rain <00:01.90>traces <00:02.60>lanterns <00:03.50>down <00:04.10>the <00:04.60>glass
[00:05.80]<00:05.80>Cobblestones <00:06.80>shimmer <00:07.60>as <00:08.10>the <00:08.60>headlights <00:09.60>pass
[00:10.90]<00:10.90>Carriage <00:11.75>twenty-eight <00:12.80>hums <00:13.45>along <00:14.10>the <00:14.70>wire
[00:16.10]<00:16.10>Warm <00:16.80>amber <00:17.55>windows <00:18.45>through <00:19.10>the <00:19.70>blue <00:20.30>mist
[00:21.70]<00:21.70>Hold <00:22.40>the <00:23.00>night <00:23.85>between <00:24.65>each <00:25.30>station <00:26.40>bell`;

// Sample classic line-synced LRC
const SAMPLE_LRC_GLASS_HARBOR = `[ti:Glass Harbor]
[ar:Maren Lind]
[al:Fjord Nocturnes]
[00:01.40]Silver water beneath a coastal haze
[00:06.40]Weathered timber reaching toward the gray
[00:11.60]Not a single ripple breaks the mountain line
[00:16.90]Only distant tide bells keeping quiet time
[00:22.40]Drift until the blue hour turns to night`;

// Sample SRT subtitle-format lyrics
const SAMPLE_SRT_VELVET_OSCILLATOR = `1
00:00:01,000 --> 00:00:05,800
Two glass filaments warming in the dark

2
00:00:06,200 --> 00:00:11,100
Magnetic ribbon turning slow and true

3
00:00:11,600 --> 00:00:16,800
Analog harmonics breathing through the room

4
00:00:17,200 --> 00:00:22,600
Every subtle crackle holds a memory

5
00:00:23,100 --> 00:00:28,800
Let the velvet oscillator carry us home`;

export interface DemoBundle {
  tracks: TrackRecord[];
  lyrics: LyricRecord[];
  playlists: PlaylistRecord[];
}

export async function seedDemoLibrary(force = false): Promise<boolean> {
  const alreadySeeded = await getMetaFlag('demo_seeded_v1');
  if (alreadySeeded && !force) {
    // Non-destructively patch earlier demo TTML overlap if not yet patched
    const patched = await getMetaFlag('demo_ttml_patched_v2');
    if (!patched) {
      const existingTracks = await getAllTracks();
      const amber = existingTracks.find((t) => t.id === 'demo_amber_solstice');
      if (amber) {
        const fixed = parseLyricsFile(
          SAMPLE_TTML_AMBER_SOLSTICE,
          'Amber Solstice.ttml',
          amber.id,
          amber.duration
        );
        await saveLyric(fixed);
      }
      await setMetaFlag('demo_ttml_patched_v2', true);
    }
    return false;
  }

  const existing = await getAllTracks();
  if (existing.length > 0 && !force) {
    await setMetaFlag('demo_seeded_v1', true);
    return false;
  }

  const now = Date.now();

  const definitions: Array<{
    track: Omit<TrackRecord, 'fileSize'>;
    synth: SynthSpec;
    lyricRaw: string;
    lyricFileName: string;
  }> = [
    {
      track: {
        id: 'demo_amber_solstice',
        title: 'Amber Solstice',
        artist: 'Kaelen Voss',
        album: 'Travertine Echoes',
        genre: 'Ambient Electronic',
        year: 2026,
        duration: 31,
        format: 'WAV',
        mimeType: 'audio/wav',
        fileName: 'Kaelen Voss - Amber Solstice.wav',
        artworkUrl: SAMPLE_COVERS.amberSolstice,
        artworkBytes: 184000,
        dominantColor: '#C98A42',
        addedAt: now - 1000 * 60 * 12,
        playCount: 14,
        isFavorite: true,
        isSample: true,
      },
      synth: {
        durationSec: 31,
        bpm: 84,
        chords: [
          [220, 261.63, 329.63, 392.0], // Am7
          [174.61, 220, 261.63, 329.63], // Fmaj7
          [196.0, 246.94, 293.66, 392.0], // G6
          [164.81, 196.0, 246.94, 293.66], // Em7
        ],
        bass: [110, 87.31, 98.0, 82.41],
        melody: [523.25, 0, 659.25, 587.33, 523.25, 0, 440, 392, 440, 0, 523.25, 659.25, 587.33, 0, 493.88, 0],
        brightness: 0.72,
        pulseStyle: 'ambient',
      },
      lyricRaw: SAMPLE_TTML_AMBER_SOLSTICE,
      lyricFileName: 'Amber Solstice.ttml',
    },
    {
      track: {
        id: 'demo_midnight_tram',
        title: 'Midnight Tram 28',
        artist: 'Sora & Linden',
        album: 'Rain on Avenida',
        genre: 'Downtempo',
        year: 2025,
        duration: 28,
        format: 'WAV',
        mimeType: 'audio/wav',
        fileName: 'Sora & Linden - Midnight Tram 28.wav',
        artworkUrl: SAMPLE_COVERS.midnightTram,
        artworkBytes: 176000,
        dominantColor: '#4A6886',
        addedAt: now - 1000 * 60 * 48,
        playCount: 9,
        isFavorite: true,
        isSample: true,
      },
      synth: {
        durationSec: 28,
        bpm: 96,
        chords: [
          [146.83, 174.61, 220.0, 261.63], // Dm7
          [196.0, 233.08, 293.66, 349.23], // Gm7
          [130.81, 164.81, 196.0, 246.94], // Cmaj7
          [110.0, 130.81, 164.81, 220.0],  // Am
        ],
        bass: [73.42, 98.0, 65.41, 55.0],
        melody: [440, 523.25, 0, 587.33, 523.25, 440, 392, 0, 349.23, 392, 440, 0, 523.25, 440, 329.63, 0],
        brightness: 0.65,
        pulseStyle: 'groove',
      },
      lyricRaw: SAMPLE_ELRC_MIDNIGHT_TRAM,
      lyricFileName: 'Midnight Tram 28.lrc',
    },
    {
      track: {
        id: 'demo_glass_harbor',
        title: 'Glass Harbor',
        artist: 'Maren Lind',
        album: 'Fjord Nocturnes',
        genre: 'Modern Classical',
        year: 2026,
        duration: 29,
        format: 'WAV',
        mimeType: 'audio/wav',
        fileName: 'Maren Lind - Glass Harbor.wav',
        artworkUrl: SAMPLE_COVERS.glassHarbor,
        artworkBytes: 162000,
        dominantColor: '#5B7083',
        addedAt: now - 1000 * 60 * 140,
        playCount: 6,
        isFavorite: false,
        isSample: true,
      },
      synth: {
        durationSec: 29,
        bpm: 72,
        chords: [
          [196.0, 246.94, 293.66, 369.99], // Gmaj7
          [164.81, 196.0, 246.94, 329.63], // Em7
          [130.81, 164.81, 196.0, 246.94], // Cmaj7
          [146.83, 185.0, 220.0, 293.66],  // D
        ],
        bass: [98.0, 82.41, 65.41, 73.42],
        melody: [587.33, 0, 493.88, 0, 392.0, 440.0, 493.88, 0, 587.33, 659.25, 587.33, 0, 440.0, 0, 392.0, 0],
        brightness: 0.45,
        pulseStyle: 'nocturne',
      },
      lyricRaw: SAMPLE_LRC_GLASS_HARBOR,
      lyricFileName: 'Glass Harbor.lrc',
    },
    {
      track: {
        id: 'demo_velvet_oscillator',
        title: 'Velvet Oscillator',
        artist: 'Kaelen Voss',
        album: 'Analog Tape Studies',
        genre: 'Nu-Jazz Electronic',
        year: 2025,
        duration: 30,
        format: 'WAV',
        mimeType: 'audio/wav',
        fileName: 'Kaelen Voss - Velvet Oscillator.wav',
        artworkUrl: SAMPLE_COVERS.velvetOscillator,
        artworkBytes: 192000,
        dominantColor: '#A86D38',
        addedAt: now - 1000 * 60 * 240,
        playCount: 11,
        isFavorite: true,
        isSample: true,
      },
      synth: {
        durationSec: 30,
        bpm: 90,
        chords: [
          [174.61, 207.65, 261.63, 311.13], // Fm7
          [155.56, 196.0, 233.08, 293.66],  // Ebmaj7
          [138.59, 174.61, 207.65, 261.63], // Dbmaj7
          [130.81, 164.81, 196.0, 233.08],  // C7
        ],
        bass: [87.31, 77.78, 69.3, 65.41],
        melody: [523.25, 466.16, 0, 415.3, 392.0, 0, 349.23, 392.0, 415.3, 0, 466.16, 523.25, 466.16, 0, 392.0, 0],
        brightness: 0.8,
        pulseStyle: 'analog',
      },
      lyricRaw: SAMPLE_SRT_VELVET_OSCILLATOR,
      lyricFileName: 'Velvet Oscillator.srt',
    },
  ];

  for (const def of definitions) {
    const blob = synthesizeMusicalWavBlob(def.synth);
    const fullTrack: TrackRecord = {
      ...def.track,
      fileSize: blob.size,
    };
    await saveTrackWithBlob(fullTrack, blob);

    const parsed = parseLyricsFile(def.lyricRaw, def.lyricFileName, fullTrack.id, fullTrack.duration);
    await saveLyric(parsed);
  }

  const starterPlaylists: PlaylistRecord[] = [
    {
      id: 'pl_late_night_acoustics',
      name: 'Late Night Acoustics',
      description: 'Warm analog pads and rain-lit nocturnes stored offline.',
      trackIds: ['demo_amber_solstice', 'demo_midnight_tram', 'demo_glass_harbor'],
      createdAt: now - 1000 * 60 * 300,
      updatedAt: now - 1000 * 60 * 30,
    },
    {
      id: 'pl_studio_mastering',
      name: 'Warm Tape Sessions',
      description: 'Curated works by Kaelen Voss & studio collaborators.',
      trackIds: ['demo_velvet_oscillator', 'demo_amber_solstice'],
      createdAt: now - 1000 * 60 * 500,
      updatedAt: now - 1000 * 60 * 60,
    },
  ];

  for (const pl of starterPlaylists) {
    await savePlaylist(pl);
  }

  await setMetaFlag('demo_seeded_v1', true);
  return true;
}
