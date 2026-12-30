import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatBytes,
  formatTime,
  getExtensionFormat,
  parseFilenameFallback,
} from '../src/utils/audioMetadata.ts';
import { parseLyricsFile } from '../src/utils/lyricsParser.ts';
import {
  buildPathFromRoute,
  getDocumentTitleForRoute,
  parseRouteFromPathname,
} from '../src/utils/router.ts';
import {
  hasJapaneseKana,
  hasNonLatinScript,
  needsServerRomanization,
} from '../src/utils/romanize.ts';
import { getSpicyWordPhysics } from '../src/utils/lyrics/spicyAnimator.ts';
import { getSlowWordMotionFactor } from '../src/utils/lyrics/spicy/Animator/Lyrics/LyricsAnimator.ts';
import {
  autoFixLyricTimestamps,
  autoFixSingleLine,
  canAutoFixReport,
  evaluateLyricMetadataMatch,
  extractVocalEnvelopeFromPcm,
  verifyLyricsAgainstEnvelope,
} from '../src/utils/lyricsAudioVerify.ts';
import { formatTrackName } from '../src/utils/trackNameFormatter.ts';
import {
  getGeminiStatus,
  normalizeRenameResults,
  runGeminiPickLyrics,
  runGeminiRenameBatch,
  selectBestLyricFallback,
} from '../api/_lib/geminiTasks.ts';
import type { LyricRecord } from '../src/types/music.ts';

describe('audioMetadata helpers', () => {
  it('formats durations cleanly', () => {
    assert.equal(formatTime(0), '0:00');
    assert.equal(formatTime(65), '1:05');
    assert.equal(formatTime(-5), '0:00');
    assert.equal(formatTime(Number.NaN), '0:00');
  });

  it('formats byte sizes cleanly', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  });

  it('detects audio format from extension or MIME type', () => {
    assert.equal(getExtensionFormat('song.flac', ''), 'FLAC');
    assert.equal(getExtensionFormat('song.m4a', ''), 'M4A');
    assert.equal(getExtensionFormat('track', 'audio/ogg'), 'OGG');
    assert.equal(getExtensionFormat('track', 'audio/mpeg'), 'MP3');
  });

  it('parses Artist - Title fallback filenames', () => {
    assert.deepEqual(parseFilenameFallback('01 - Midnight City - M83.mp3'), {
      artist: 'Midnight City',
      title: 'M83',
    });
    assert.deepEqual(parseFilenameFallback('Daft Punk - Harder Better.flac'), {
      artist: 'Daft Punk',
      title: 'Harder Better',
    });
    assert.deepEqual(parseFilenameFallback('03_Ocean_Eyes.wav'), {
      artist: 'Unknown Artist',
      title: 'Ocean Eyes',
    });
  });
});

describe('lyricsParser', () => {
  it('parses line-synced LRC with metadata tags', () => {
    const lrc = '[ti:Test Song]\n[ar:Test Artist]\n[00:10.00]First line\n[00:14.50]Second line';
    const rec = parseLyricsFile(lrc, 'test.lrc', 'trk_1', 120);
    assert.equal(rec.syncMode, 'line');
    assert.equal(rec.lines.length, 2);
    assert.equal(rec.lines[0].text, 'First line');
    assert.equal(rec.lines[0].startTime, 10);
    assert.equal(rec.metadata?.title, 'Test Song');
    assert.equal(rec.metadata?.artist, 'Test Artist');
  });

  it('parses enhanced word-synced LRC', () => {
    const elrc = '[00:01.00]<00:01.00>Hel<00:01.20>lo <00:01.50>world';
    const rec = parseLyricsFile(elrc, 'test.lrc', 'trk_2', 30);
    assert.equal(rec.syncMode, 'word');
    assert.ok(rec.lines[0].words && rec.lines[0].words.length >= 2);
  });

  it('parses plain text lyrics', () => {
    const rec = parseLyricsFile('Line one\nLine two\nLine three', 'song.txt', 'trk_3', 90);
    assert.equal(rec.syncMode, 'plain');
    assert.equal(rec.lines.length, 3);
  });
});

describe('romanize script checks', () => {
  it('detects non-Latin scripts and Japanese kana', () => {
    assert.equal(hasNonLatinScript('Hello world'), false);
    assert.equal(hasNonLatinScript('こんにちは'), true);
    assert.equal(hasJapaneseKana('こんにちは世界'), true);
    assert.equal(hasJapaneseKana('你好世界'), false);
  });

  it('checks unconverted Japanese kanji in romanized output', () => {
    assert.equal(
      needsServerRomanization([{ text: '東京へ行く', romanized: 'Tokyo e iku' }]),
      false
    );
    assert.equal(
      needsServerRomanization([{ text: '東京へ行く', romanized: '東京he iku' }]),
      true
    );
    assert.equal(
      needsServerRomanization([{ text: '東京', romanized: '東京' }]),
      false
    );
  });
});

describe('router helpers', () => {
  it('builds and parses paths symmetrically', () => {
    const route = { section: 'albums' as const, album: 'Random Access Memories', artist: null, playlistId: null };
    const path = buildPathFromRoute(route);
    assert.equal(path, '/albums/Random%20Access%20Memories');
    assert.deepEqual(parseRouteFromPathname(path).route, route);
  });

  it('includes optional playlist name in document title', () => {
    assert.equal(
      getDocumentTitleForRoute(
        { section: 'playlists', album: null, artist: null, playlistId: 'pl_1' },
        'Late Night Drive'
      ),
      'Late Night Drive · EchoVault'
    );
  });
});

describe('slow-word character motion scaling', () => {
  it('keeps fast words completely still in both renderers', () => {
    const fast = getSpicyWordPhysics(0.32, true, false);
    assert.equal(fast.isLongHeld, false);
    assert.equal(fast.maxLiftPx, 0);
    assert.equal(fast.bobPx, 0);
    assert.equal(fast.maxScaleDelta, 0);
    assert.equal(getSlowWordMotionFactor(320), 0);
    assert.equal(getSlowWordMotionFactor(549), 0);
  });

  it('scales lift, bob, and scale monotonically with how slow a word is sung', () => {
    const medium = getSpicyWordPhysics(0.9, true, false);
    const slow = getSpicyWordPhysics(1.6, true, false);
    const verySlow = getSpicyWordPhysics(2.8, true, false);

    assert.ok(medium.maxLiftPx > 0);
    assert.ok(slow.maxLiftPx > medium.maxLiftPx);
    assert.ok(verySlow.maxLiftPx > slow.maxLiftPx);
    assert.ok(verySlow.bobPx > slow.bobPx && slow.bobPx > medium.bobPx);
    assert.ok(verySlow.maxScaleDelta > slow.maxScaleDelta && slow.maxScaleDelta > medium.maxScaleDelta);

    const fMed = getSlowWordMotionFactor(900);
    const fSlow = getSlowWordMotionFactor(1600);
    const fVerySlow = getSlowWordMotionFactor(2800);
    assert.ok(fMed > 0 && fSlow > fMed && fVerySlow > fSlow);
  });
});

function buildSyntheticVocalPcm(
  durationSec: number,
  sampleRate: number,
  phrases: Array<[number, number]>
): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const inPhrase = phrases.some(([a, b]) => t >= a && t <= b);
    // Low bass rumble everywhere (should be filtered out by 300Hz HPF)
    const bass = Math.sin(2 * Math.PI * 75 * t) * 0.18;
    // Vocal-band formant harmonic inside sung phrases
    const vocal = inPhrase
      ? (Math.sin(2 * Math.PI * 520 * t) * 0.45 + Math.sin(2 * Math.PI * 1040 * t) * 0.25)
      : 0;
    pcm[i] = bass + vocal;
  }
  return pcm;
}

describe('lyricsAudioVerify', () => {
  const baseTrack = { id: 't1', title: 'Midnight City', artist: 'M83', duration: 24 };
  const sampleRate = 8000;
  const phrases: Array<[number, number]> = [
    [3.0, 5.5],
    [8.0, 10.5],
    [13.0, 15.5],
    [18.0, 20.5],
  ];

  function makeLyric(offsetSec: number, meta?: { title?: string; artist?: string }): LyricRecord {
    return {
      trackId: 't1',
      format: 'lrc',
      syncMode: 'line',
      offsetMs: 0,
      fileName: 'test.lrc',
      rawSize: 100,
      updatedAt: 0,
      metadata: meta,
      lines: phrases.map(([a, b], i) => ({
        id: `l_${i}`,
        startTime: a + offsetSec,
        endTime: b + offsetSec,
        text: `Line ${i + 1}`,
      })),
    };
  }

  it('evaluates lyric header metadata against track info', () => {
    assert.equal(
      evaluateLyricMetadataMatch(baseTrack, {
        metadata: { title: 'Midnight City (Remastered)', artist: 'M83' },
      }).status,
      'match'
    );
    assert.equal(
      evaluateLyricMetadataMatch(baseTrack, {
        metadata: { title: 'Bohemian Rhapsody', artist: 'Queen' },
      }).status,
      'mismatch'
    );
    assert.equal(evaluateLyricMetadataMatch(baseTrack, {}).status, 'unknown');
  });

  it('verifies well-aligned lyrics as good', () => {
    const pcm = buildSyntheticVocalPcm(24, sampleRate, phrases);
    const env = extractVocalEnvelopeFromPcm(pcm, pcm, sampleRate, 24);
    const report = verifyLyricsAgainstEnvelope(baseTrack, makeLyric(0), env);
    assert.equal(report.verdict, 'good');
    assert.ok(report.vocalLineCoveragePct >= 95);
    assert.ok(Math.abs(report.suggestedOffsetMs) <= 250);
  });

  it('detects shifted offset and suggests the right correction sign', () => {
    const pcm = buildSyntheticVocalPcm(24, sampleRate, phrases);
    const env = extractVocalEnvelopeFromPcm(pcm, pcm, sampleRate, 24);
    // Lyrics stamped 1.6s too early -> audioTime = lyricTime + 1.6s -> suggestedOffsetMs ~ +1600ms
    const report = verifyLyricsAgainstEnvelope(baseTrack, makeLyric(-1.6), env);
    assert.equal(report.verdict, 'offset');
    assert.ok(
      Math.abs(report.suggestedOffsetMs - 1600) <= 250,
      `Expected ~+1600ms, got ${report.suggestedOffsetMs}ms`
    );
    assert.ok(report.suggestedSyncScore > report.currentSyncScore);
  });

  it('flags mismatched metadata and silent audio safely', () => {
    const pcm = buildSyntheticVocalPcm(24, sampleRate, phrases);
    const env = extractVocalEnvelopeFromPcm(pcm, pcm, sampleRate, 24);
    const wrongMeta = verifyLyricsAgainstEnvelope(
      baseTrack,
      makeLyric(0, { title: 'Completely Different Song', artist: 'Other Band' }),
      env
    );
    assert.equal(wrongMeta.verdict, 'mismatch');

    const silentPcm = new Float32Array(24 * sampleRate);
    const silentEnv = extractVocalEnvelopeFromPcm(silentPcm, null, sampleRate, 24);
    const silentReport = verifyLyricsAgainstEnvelope(baseTrack, makeLyric(0), silentEnv);
    assert.equal(silentReport.verdict, 'mismatch');
    assert.ok(Number.isFinite(silentReport.overallScore));
  });

  it('auto-fixes shifted lines, word timestamps, and out-of-bounds lines to good alignment', () => {
    const pcm = buildSyntheticVocalPcm(24, sampleRate, phrases);
    const env = extractVocalEnvelopeFromPcm(pcm, pcm, sampleRate, 24);
    const broken = makeLyric(-1.6);
    broken.lines[0].words = [
      { text: 'Line', startTime: broken.lines[0].startTime, endTime: broken.lines[0].startTime + 0.8 },
      { text: '1', startTime: broken.lines[0].startTime + 0.8, endTime: broken.lines[0].endTime },
    ];
    // Push last line past end briefly via bad endTime
    broken.lines[3].endTime = 28;

    const before = verifyLyricsAgainstEnvelope(baseTrack, broken, env);
    assert.equal(canAutoFixReport(before), true);

    const fix = autoFixLyricTimestamps(broken, before);
    assert.equal(fix.fixedLyric.offsetMs, 0);
    assert.ok(fix.changedLineCount >= 4);
    assert.ok(fix.fixedLyric.lines[3].endTime <= 24);
    assert.ok(fix.fixedLyric.lines[0].words && fix.fixedLyric.lines[0].words[0].startTime >= fix.fixedLyric.lines[0].startTime - 0.01);

    // Ensure strict monotonic ordering
    for (let i = 1; i < fix.fixedLyric.lines.length; i++) {
      assert.ok(fix.fixedLyric.lines[i].startTime > fix.fixedLyric.lines[i - 1].startTime);
    }

    const after = verifyLyricsAgainstEnvelope(baseTrack, fix.fixedLyric, env);
    assert.equal(after.verdict, 'good');
    assert.ok(after.overallScore > before.overallScore);
    assert.ok(fix.lineChanges.length >= 4);
  });

  it('fixes a single shifted line individually without moving other lines', () => {
    const pcm = buildSyntheticVocalPcm(24, sampleRate, phrases);
    const env = extractVocalEnvelopeFromPcm(pcm, pcm, sampleRate, 24);
    const lyric = makeLyric(0);
    // Shift ONLY line 2 (index 1) 1.5s early
    lyric.lines[1].startTime = 6.5;
    lyric.lines[1].endTime = 9.0;

    const report = verifyLyricsAgainstEnvelope(baseTrack, lyric, env);
    const single = autoFixSingleLine(lyric, 'l_1', report);
    assert.ok(single !== null);
    assert.equal(single!.fixedLyric.lines[0].startTime, lyric.lines[0].startTime);
    assert.equal(single!.fixedLyric.lines[2].startTime, lyric.lines[2].startTime);
    assert.ok(
      Math.abs(single!.fixedLyric.lines[1].startTime - 8.0) <= 0.35,
      `Expected line 2 snapped near 8.0s, got ${single!.fixedLyric.lines[1].startTime}`
    );
  });
});

describe('formatTrackName', () => {
  it('removes TV size, official, video, and codec clutter', () => {
    assert.equal(
      formatTrackName({ title: 'Idol (TV size ver.) [Official Music Video]', artist: 'YOASOBI' }).title,
      'Idol'
    );
    assert.equal(
      formatTrackName({ title: 'Unravel (TV Size) | Official Audio', artist: 'TK' }).title,
      'Unravel'
    );
    assert.equal(
      formatTrackName({ title: '01_midnight_city_(tv_size_ver.)_320kbps.mp3', artist: 'M83' }).title,
      'Midnight City'
    );
  });

  it('preserves slowed, reverb, remix, sped up, live, acoustic, and feat tags', () => {
    assert.equal(
      formatTrackName({
        title: 'Blinding Lights (Slowed + Reverb) [Official Audio]',
        artist: 'The Weeknd',
      }).title,
      'Blinding Lights (Slowed + Reverb)'
    );
    assert.equal(
      formatTrackName({
        title: 'Faded (Alan Walker Remix) (Official Video)',
        artist: 'Alan Walker',
      }).title,
      'Faded (Alan Walker Remix)'
    );
    assert.equal(
      formatTrackName({
        title: 'Memories (Sped Up) - Lyrics',
        artist: 'Artist',
      }).title,
      'Memories (Sped Up)'
    );
    assert.equal(
      formatTrackName({
        title: 'Song Name (Official Slowed + Reverb Audio)',
        artist: 'Artist',
      }).title,
      'Song Name (Slowed + Reverb)'
    );
    assert.equal(
      formatTrackName({
        title: 'Everglow (feat. Chris Martin) (Acoustic)',
        artist: 'Coldplay',
      }).title,
      'Everglow (feat. Chris Martin) (Acoustic)'
    );
    assert.equal(
      formatTrackName({
        title: 'After Dark (8D Audio) [Official Video]',
        artist: 'Mr.Kitty',
      }).title,
      'After Dark (8D Audio)'
    );
  });

  it('formats casing and extracts artist when unknown without breaking non-Latin titles', () => {
    const res = formatTrackName({
      title: '02 - MIDNIGHT CITY (TV SIZE VER.)',
      artist: 'Unknown Artist',
    });
    assert.equal(res.title, 'Midnight City');

    const split = formatTrackName({
      title: 'daft punk - instant crush [official video]',
      artist: 'Unknown Artist',
    });
    assert.equal(split.artist, 'Daft Punk');
    assert.equal(split.title, 'Instant Crush');

    const jp = formatTrackName({
      title: 'アイドル (TV size ver.)',
      artist: 'YOASOBI',
    });
    assert.equal(jp.title, 'アイドル');
  });
});

describe('geminiTasks (rename & pick-lyrics)', () => {
  it('reports unconfigured status and returns 503 when GEMINI_API_KEY is unset', async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      assert.equal(getGeminiStatus().configured, false);

      const renameRes = await runGeminiRenameBatch({
        tracks: [{ title: 'Idol (TV size ver.)', artist: 'YOASOBI' }],
      });
      assert.equal(renameRes.status, 503);
      assert.equal(renameRes.body.configured, false);

      const pickRes = await runGeminiPickLyrics({
        track: { title: 'Idol', artist: 'YOASOBI', duration: 210 },
        candidates: [
          { title: 'Idol', syncMode: 'line', duration: 210 },
          { title: 'Idol', syncMode: 'word', duration: 211 },
        ],
      });
      assert.equal(pickRes.status, 503);
      assert.equal(pickRes.body.bestIndex, 1); // strongly prefers word-synced fallback
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });

  it('uses zero-token shortcut for single lyric candidate and normalizes rename results', async () => {
    const single = await runGeminiPickLyrics({
      track: { title: 'Solo Song', artist: 'Artist', duration: 180 },
      candidates: [{ title: 'Solo Song', syncMode: 'word', duration: 180 }],
    });
    assert.equal(single.status, 200);
    assert.equal(single.body.usedGemini, false);
    assert.equal(single.body.bestIndex, 0);

    const bestIdx = selectBestLyricFallback(200, [
      { title: 'Track', syncMode: 'plain', duration: 200, lineCount: 40 },
      { title: 'Track', syncMode: 'line', duration: 200, lineCount: 40 },
      { title: 'Track', syncMode: 'word', duration: 202, lineCount: 38 },
    ]);
    assert.equal(bestIdx, 2);

    const renamed = normalizeRenameResults(
      [
        { i: 0, t: 'Idol', a: 'YOASOBI' },
        [1, 'Blinding Lights (Slowed + Reverb)', 'The Weeknd'],
        { i: 99, t: 'Ignore Me', a: 'Nobody' },
      ],
      [
        { title: 'Idol (TV size ver.)', artist: 'YOASOBI' },
        { title: 'Blinding Lights (Slowed + Reverb) [Official Audio]', artist: 'Unknown' },
      ]
    );
    assert.equal(renamed.length, 2);
    assert.deepEqual(renamed[0], { index: 0, title: 'Idol', artist: 'YOASOBI' });
    assert.deepEqual(renamed[1], {
      index: 1,
      title: 'Blinding Lights (Slowed + Reverb)',
      artist: 'The Weeknd',
    });
  });
});

