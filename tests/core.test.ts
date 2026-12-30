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
