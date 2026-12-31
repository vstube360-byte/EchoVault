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
import { formatTrackName } from '../src/utils/trackNameFormatter.ts';
import {
  getGeminiStatus,
  normalizeRenameResults,
  runGeminiPickLyrics,
  runGeminiRenameBatch,
  selectBestLyricFallback,
} from '../api/_lib/geminiTasks.ts';
import {
  autoDistributeWordTimings,
  buildLyricRecordFromMaker,
  formatMakerText,
  makerLinesFromLyricRecord,
  parseMakerText,
  syncWordsFromText,
} from '../src/utils/lyrics/makerUtils.ts';
import type { TrackRecord } from '../src/types/music.ts';
import {
  getBlockWordLyrics,
  stripWordSyncFromLyric,
} from '../src/utils/onlineLyrics.ts';
import {
  isOfficialSpotifyImageUrl,
  isOfficialYouTubeImageUrl,
  matchesArtistStrictly,
  matchesTrackStrictly,
  sanitizeHttpsUrl,
  upgradeYouTubeArtworkUrl,
} from '../api/_lib/mediaArt.ts';
import { LYRIC_VISUAL_SPEC, lyricInkRgba } from '../src/utils/lyrics/lyricVisualSpec.ts';
import {
  formatYtMusicSongItem,
  parseDurationText,
  sanitizeYouTubeMusicUrl,
  searchYouTubeMusicCatalog,
} from '../api/_lib/ytMusicSearch.ts';
import {
  clearGeminiRenameStats,
  computeRenameBreakdown,
  getGeminiRenameStats,
  recordGeminiRenameBatch,
} from '../src/utils/geminiRenameStats.ts';
import {
  isSpotifyOrYtmUrl,
  parseSpotdlSaveFile,
} from '../src/utils/spotdlClient.ts';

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

    const metaMatchedIdx = selectBestLyricFallback(
      {
        title: 'Midnight City',
        artist: 'M83',
        album: "Hurry Up, We're Dreaming",
        year: 2011,
        genre: 'Synth-pop',
        duration: 243,
      },
      [
        {
          title: 'Different Song',
          artist: 'Other Artist',
          album: 'Wrong Album',
          syncMode: 'word',
          duration: 180,
          lineCount: 25,
          preview: 'Unrelated line / Second line',
        },
        {
          title: 'Midnight City',
          artist: 'M83',
          album: "Hurry Up, We're Dreaming",
          syncMode: 'word',
          duration: 243,
          lineCount: 42,
          preview: 'Waiting in a car / Waiting for a ride in the dark',
        },
      ]
    );
    assert.equal(metaMatchedIdx, 1);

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

describe('lyricsMakerUtils', () => {
  const sampleTrack: TrackRecord = {
    id: 'trk_maker',
    title: 'Neon Nights',
    artist: 'Duo',
    album: 'Singles',
    duration: 180,
    format: 'MP3',
    mimeType: 'audio/mpeg',
    fileSize: 1024,
    fileName: 'neon.mp3',
    dominantColor: '#3366ff',
    addedAt: 0,
    playCount: 0,
  };

  it('parses multiple lyrics in one line, speakers, background-only, and 3+ pipe segments', () => {
    const parsed = parseMakerText(
      [
        'Hold me closer | yeah don\'t let go',
        'v2: Under neon skies (still waiting)',
        '(ooh yeah)',
        'Part A | Part B | Part C',
      ].join('\n')
    );

    assert.equal(parsed.length, 5);
    assert.equal(parsed[0].text, 'Hold me closer');
    assert.equal(parsed[0].backgroundText, "yeah don't let go");
    assert.equal(parsed[1].speaker, 'v2');
    assert.equal(parsed[1].text, 'Under neon skies');
    assert.equal(parsed[1].backgroundText, 'still waiting');
    assert.equal(parsed[2].text, 'ooh yeah');
    assert.equal(parsed[2].isBackgroundOnly, true);
    assert.equal(parsed[3].text, 'Part A');
    assert.equal(parsed[3].backgroundText, 'Part B');
    assert.equal(parsed[4].text, 'Part C');
    assert.equal(parsed[4].speaker, 'v2');

    // Verify clean round-trip formatting
    const formatted = formatMakerText(parsed.slice(0, 3));
    assert.equal(
      formatted,
      "Hold me closer | yeah don't let go\nv2: Under neon skies | still waiting\n(ooh yeah)"
    );
  });

  it('builds word-synced LyricRecord with both main and secondary word timestamps', () => {
    const parsed = parseMakerText('Shine so bright | oh oh');
    parsed[0].startTime = 10;
    parsed[0].endTime = 14;
    parsed[0].words = autoDistributeWordTimings(syncWordsFromText(parsed[0].text), 10, 14);
    parsed[0].backgroundStartTime = 12;
    parsed[0].backgroundEndTime = 14.5;
    parsed[0].backgroundWords = autoDistributeWordTimings(
      syncWordsFromText(parsed[0].backgroundText),
      12,
      14.5
    );

    const record = buildLyricRecordFromMaker(parsed, sampleTrack);
    assert.equal(record.syncMode, 'word');
    assert.equal(record.lines.length, 1);
    assert.equal(record.lines[0].words?.length, 3);
    assert.equal(record.lines[0].backgroundText, 'oh oh');
    assert.equal(record.lines[0].backgroundWords?.length, 2);
    assert.equal(record.lines[0].backgroundWords?.[0].isBackground, true);
    assert.ok(record.lines[0].words![0].startTime >= 10);
    assert.ok(record.lines[0].words![2].endTime <= 14.01);

    // Hydrates back losslessly into maker lines
    const rehydrated = makerLinesFromLyricRecord(record);
    assert.equal(rehydrated[0].words.length, 3);
    assert.equal(rehydrated[0].backgroundWords.length, 2);
    assert.equal(rehydrated[0].backgroundText, 'oh oh');
  });
});

describe('geminiRenameStats', () => {
  it('computes renamed vs kept-original breakdown percentages accurately', () => {
    assert.deepEqual(
      computeRenameBreakdown({
        renamedCount: 0,
        unchangedCount: 0,
        lastUpdatedAt: null,
        entries: [],
      }),
      { total: 0, renamedCount: 0, unchangedCount: 0, renamedPct: 0, unchangedPct: 0 }
    );

    assert.deepEqual(
      computeRenameBreakdown({
        renamedCount: 3,
        unchangedCount: 1,
        lastUpdatedAt: 1000,
        entries: [],
      }),
      { total: 4, renamedCount: 3, unchangedCount: 1, renamedPct: 75, unchangedPct: 25 }
    );
  });

  it('records only Gemini decisions and deduplicates recent history entries by trackId', () => {
    const prevStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });

    try {
      clearGeminiRenameStats();
      recordGeminiRenameBatch([
        {
          trackId: 't1',
          originalTitle: 'Idol (TV size ver.)',
          originalArtist: 'YOASOBI',
          finalTitle: 'Idol',
          finalArtist: 'YOASOBI',
          renamed: true,
          usedGemini: true,
          source: 'upload',
        },
        {
          trackId: 't2',
          originalTitle: 'Midnight City',
          originalArtist: 'M83',
          finalTitle: 'Midnight City',
          finalArtist: 'M83',
          renamed: false,
          usedGemini: true,
          source: 'upload',
        },
        {
          trackId: 't3',
          originalTitle: 'Offline Track (HD)',
          originalArtist: 'Artist',
          finalTitle: 'Offline Track',
          finalArtist: 'Artist',
          renamed: true,
          usedGemini: false,
          source: 'upload',
        },
      ]);

      const stats = getGeminiRenameStats();
      assert.equal(stats.renamedCount, 1);
      assert.equal(stats.unchangedCount, 1);
      assert.equal(stats.entries.length, 2);

      // Re-checking t1 updates its recent history entry without duplicating
      recordGeminiRenameBatch([
        {
          trackId: 't1',
          originalTitle: 'Idol',
          originalArtist: 'YOASOBI',
          finalTitle: 'Idol',
          finalArtist: 'YOASOBI',
          renamed: false,
          usedGemini: true,
          source: 'manual',
        },
      ]);

      const after = getGeminiRenameStats();
      assert.equal(after.renamedCount, 1);
      assert.equal(after.unchangedCount, 2);
      assert.equal(after.entries.length, 2);
      assert.equal(after.entries[0].trackId, 't1');
      assert.equal(after.entries[0].renamed, false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});

describe('blockWordLyrics', () => {
  it('defaults to false (ticked off) when unset', () => {
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    try {
      assert.equal(getBlockWordLyrics(), false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it('prefers line-synced over word-synced when blockWordLyrics is true', () => {
    const candidates = [
      { title: 'Starlight', artist: 'Muse', duration: 240, syncMode: 'word' as const, lineCount: 40 },
      { title: 'Starlight', artist: 'Muse', duration: 240, syncMode: 'line' as const, lineCount: 40 },
      { title: 'Starlight', artist: 'Muse', duration: 240, syncMode: 'plain' as const, lineCount: 40 },
    ];
    assert.equal(
      selectBestLyricFallback({ title: 'Starlight', artist: 'Muse', duration: 240 }, candidates, {
        blockWordLyrics: false,
      }),
      0
    );
    assert.equal(
      selectBestLyricFallback({ title: 'Starlight', artist: 'Muse', duration: 240 }, candidates, {
        blockWordLyrics: true,
      }),
      1
    );
  });

  it('strips word-level timings cleanly without mutating the source lyric record', () => {
    const lyric = {
      trackId: 't1',
      format: 'yrc' as const,
      syncMode: 'word' as const,
      fileName: 'sample.yrc',
      offsetMs: 0,
      updatedAt: 1000,
      rawSize: 100,
      lines: [
        {
          id: 'l1',
          startTime: 10,
          endTime: 13,
          text: 'Hello world',
          words: [
            { text: 'Hello', startTime: 10, endTime: 11.2 },
            { text: 'world', startTime: 11.2, endTime: 13 },
          ],
          backgroundText: 'echo',
          backgroundWords: [{ text: 'echo', startTime: 12, endTime: 13, isBackground: true }],
        },
      ],
    };

    const stripped = stripWordSyncFromLyric(lyric);
    assert.equal(stripped.syncMode, 'line');
    assert.equal(stripped.lines[0].text, 'Hello world');
    assert.equal(stripped.lines[0].backgroundText, 'echo');
    assert.equal(stripped.lines[0].words, undefined);
    assert.equal(stripped.lines[0].backgroundWords, undefined);
    // Original record stays intact when user toggles Block word lyrics back off
    assert.equal(lyric.syncMode, 'word');
    assert.equal(lyric.lines[0].words?.length, 2);
  });
});

describe('mediaArt official Spotify & YouTube helpers', () => {
  it('sanitizes URLs to https and rejects unsafe schemes', () => {
    assert.equal(sanitizeHttpsUrl('http://example.com/art.jpg'), 'https://example.com/art.jpg');
    assert.equal(sanitizeHttpsUrl('https://cdn.site.com/a.gif'), 'https://cdn.site.com/a.gif');
    assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeHttpsUrl('data:text/html,hi'), null);
    assert.equal(sanitizeHttpsUrl(''), null);
  });

  it('allows only official Spotify and YouTube image hosts', () => {
    assert.equal(isOfficialSpotifyImageUrl('https://i.scdn.co/image/ab67616d0000b2731234'), true);
    assert.equal(isOfficialSpotifyImageUrl('https://commons.wikimedia.org/wiki/File:x.jpg'), false);
    assert.equal(isOfficialSpotifyImageUrl('https://media.giphy.com/media/abc/giphy.gif'), false);

    assert.equal(isOfficialYouTubeImageUrl('https://i.ytimg.com/vi/4NRXx6U8ABQ/maxresdefault.jpg'), true);
    assert.equal(
      isOfficialYouTubeImageUrl('https://yt3.googleusercontent.com/abc=w1000-h1000-l90-rj'),
      true
    );
    assert.equal(isOfficialYouTubeImageUrl('https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg'), false);
    assert.equal(isOfficialYouTubeImageUrl('https://cdn.dzcdn.net/images/cover/abc.jpg'), false);
  });

  it('upgrades YouTube Music covers and strips expiring ytimg query strings', () => {
    assert.equal(
      upgradeYouTubeArtworkUrl('https://yt3.googleusercontent.com/abc=w120-h120-l90-rj', 1000, false),
      'https://yt3.googleusercontent.com/abc=w1000-h1000-l90-rj'
    );
    assert.equal(
      upgradeYouTubeArtworkUrl('https://lh3.googleusercontent.com/xyz=w60-h60-p-l90-rj', 1000, true),
      'https://lh3.googleusercontent.com/xyz=w1000-h1000-p-l90-rj'
    );
    assert.equal(
      upgradeYouTubeArtworkUrl('https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg?sqp=foo&rs=bar', 640, false),
      'https://i.ytimg.com/vi/4NRXx6U8ABQ/maxresdefault.jpg'
    );
  });

  it('strictly matches title and artist while rejecting random covers/reactions/extended edits', () => {
    assert.equal(
      matchesTrackStrictly('Blinding Lights (Official Video)', 'The Weeknd', 'Blinding Lights', 'The Weeknd'),
      true
    );
    assert.equal(
      matchesTrackStrictly('Blinding Lights (Extended Version)', 'Extended Version', 'Blinding Lights', 'The Weeknd'),
      false
    );
    assert.equal(
      matchesTrackStrictly('Vocal Coach Reacts to Blinding Lights', 'Coach', 'Blinding Lights', 'The Weeknd'),
      false
    );
    assert.equal(
      matchesTrackStrictly('Random Other Song', 'Random Artist', 'Blinding Lights', 'The Weeknd'),
      false
    );
    assert.equal(matchesArtistStrictly('The Weeknd', 'The Weeknd'), true);
    assert.equal(matchesArtistStrictly('Someone Else', 'The Weeknd'), false);
  });
});

describe('lyricVisualSpec', () => {
  it('provides consistent display font and clamped ink rgba values', () => {
    assert.ok(LYRIC_VISUAL_SPEC.fontDisplay.includes('Outfit'));
    assert.equal(LYRIC_VISUAL_SPEC.weightMain, 700);
    assert.equal(lyricInkRgba(0.96), 'rgba(255, 255, 255, 0.96)');
    assert.equal(lyricInkRgba(2), 'rgba(255, 255, 255, 1)');
    assert.equal(lyricInkRgba(-1), 'rgba(255, 255, 255, 0)');
  });
});

describe('ytMusicSearch', () => {
  it('validates YouTube Music video IDs and builds safe watch URLs', () => {
    assert.equal(
      sanitizeYouTubeMusicUrl('J7p4bzqLvCw'),
      'https://music.youtube.com/watch?v=J7p4bzqLvCw'
    );
    assert.equal(sanitizeYouTubeMusicUrl('bad'), null);
    assert.equal(sanitizeYouTubeMusicUrl('javascript:alert(1)'), null);
  });

  it('parses mm:ss and h:mm:ss duration strings', () => {
    assert.equal(parseDurationText('3:22'), 202);
    assert.equal(parseDurationText('1:02:05'), 3725);
    assert.equal(parseDurationText('3.7B plays'), 0);
  });

  it('formats raw YouTube Music song items and rejects non-YouTube artwork URLs', () => {
    const formatted = formatYtMusicSongItem({
      playlistItemData: { videoId: 'J7p4bzqLvCw' },
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song • The Weeknd • After Hours • 3:22' }] } } },
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: '3.7B plays' }] } } },
      ],
      thumbnail: {
        musicThumbnailRenderer: {
          thumbnail: {
            thumbnails: [
              { url: 'https://yt3.googleusercontent.com/abc123=w120-h120-l90-rj' },
            ],
          },
        },
      },
      badges: [
        { musicInlineBadgeRenderer: { accessibilityData: { accessibilityData: { label: 'Explicit' } } } },
      ],
    });

    assert.ok(formatted);
    assert.equal(formatted.title, 'Blinding Lights');
    assert.deepEqual(formatted.artists, ['The Weeknd']);
    assert.equal(formatted.album, 'After Hours');
    assert.equal(formatted.durationSec, 202);
    assert.equal(formatted.plays, '3.7B plays');
    assert.equal(formatted.explicit, true);
    assert.equal(formatted.musicUrl, 'https://music.youtube.com/watch?v=J7p4bzqLvCw');
    assert.ok(formatted.thumbUrl?.includes('=w160-h160-l90-rj'));

    const badArt = formatYtMusicSongItem({
      playlistItemData: { videoId: 'J7p4bzqLvCw' },
      flexColumns: [
        { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Test' }] } } },
      ],
      thumbnail: {
        musicThumbnailRenderer: {
          thumbnail: {
            thumbnails: [{ url: 'https://evil.example.com/fake.jpg' }],
          },
        },
      },
    });
    assert.ok(badArt);
    assert.equal(badArt.artworkUrl, null);
    assert.equal(badArt.thumbUrl, null);
  });

  it('rejects empty queries with HTTP 400', async () => {
    const res = await searchYouTubeMusicCatalog({ q: '   ' });
    assert.equal(res.status, 400);
    assert.equal(res.body.tracks.length, 0);
  });
});

describe('spotdlClient helpers', () => {
  it('detects Spotify and YouTube Music URLs accurately', () => {
    assert.equal(isSpotifyOrYtmUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'), true);
    assert.equal(isSpotifyOrYtmUrl('https://open.spotify.com/intl-en/playlist/37i9dQZF1DXcBWIGoYBM5M'), true);
    assert.equal(isSpotifyOrYtmUrl('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy'), true);
    assert.equal(isSpotifyOrYtmUrl('https://spotify.link/abc123'), true);
    assert.equal(isSpotifyOrYtmUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(isSpotifyOrYtmUrl('https://www.youtube.com/playlist?list=PL12345'), true);
    assert.equal(isSpotifyOrYtmUrl('Blinding Lights The Weeknd'), false);
    assert.equal(isSpotifyOrYtmUrl(''), false);
  });

  it('parses .spotdl JSON save files into track items', async () => {
    const sample = JSON.stringify([
      {
        name: 'Midnight City',
        artists: ['M83'],
        artist: 'M83',
        album_name: "Hurry Up, We're Dreaming",
        year: 2011,
        duration: 243,
        cover_url: 'https://i.scdn.co/image/example',
        url: 'https://open.spotify.com/track/1eyzqe2QqGZUmfcPZtrIyt',
        song_id: '1eyzqe2QqGZUmfcPZtrIyt',
        explicit: false,
      },
    ]);
    const file = new File([sample], 'favorites.spotdl', { type: 'application/json' });
    const parsed = await parseSpotdlSaveFile(file);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].title, 'Midnight City');
    assert.equal(parsed[0].artist, 'M83');
    assert.equal(parsed[0].album, "Hurry Up, We're Dreaming");
    assert.equal(parsed[0].year, 2011);
    assert.equal(parsed[0].duration, 243);
    assert.equal(parsed[0].source, 'spotify');
  });
});
