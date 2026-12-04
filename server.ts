import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import KuroshiroPkg from 'kuroshiro';
import KuromojiPkg from 'kuroshiro-analyzer-kuromoji';
import {
  hasJapaneseKana,
  hasNonLatinScript,
  romanizeText,
} from './src/utils/romanize';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const LRCLIB_HEADERS = {
  'User-Agent': 'EchoVault/1.0 (https://github.com/vstube360-byte/EchoVault)',
  Accept: 'application/json',
};

interface LrcLibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

interface RecognizedTrackInfo {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  artworkUrl?: string;
}

function cleanQueryText(raw: string): string {
  return raw
    .replace(/\.[^.]+$/, '')
    .replace(/^\d{1,3}[\s._-]+(?=[A-Za-z])/, '')
    .replace(
      /\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|audio|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)\)/gi,
      ' '
    )
    .replace(/\[(?:official[^\]]*|lyrics?|\d{2,4}kbps|explicit|clean|hd|hq)\]/gi, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitleAndArtist(
  rawTitle: string,
  rawArtist: string,
  rawFileName: string
): { title: string; artist: string } {
  let title = cleanQueryText(rawTitle || rawFileName || '');
  let artist = (rawArtist || '').trim();
  const isUnknownArtist = !artist || /^unknown(\s+artist)?$/i.test(artist);

  if (isUnknownArtist) {
    artist = '';
    const candidate = cleanQueryText(rawTitle || rawFileName || '');
    const parts = candidate.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) {
      artist = parts[0].trim();
      title = parts.slice(1).join(' - ').trim();
    }
  } else {
    artist = cleanQueryText(artist);
  }

  return { title, artist };
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 4500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normTokens(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titlesLookRelated(a: string, b: string): boolean {
  const na = normTokens(a);
  const nb = normTokens(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wordsA = new Set(na.split(' ').filter((w) => w.length > 1));
  const wordsB = nb.split(' ').filter((w) => w.length > 1);
  if (wordsA.size === 0 || wordsB.length === 0) return false;
  const overlap = wordsB.filter((w) => wordsA.has(w)).length;
  return overlap / Math.min(wordsA.size, wordsB.length) >= 0.6;
}

function hasValidLrcLines(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  if (/纯音乐[，,\s]*请欣赏/.test(lrc)) return false;
  const timedLines = lrc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(l) && l.replace(/\[[^\]]+\]/g, '').trim().length > 0);
  return timedLines.length >= 3;
}

function stripLrcTimestamps(lrc: string): string {
  return lrc
    .split(/\r?\n/)
    .map((line) => line.replace(/\[[^\]]+\]/g, '').replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim())
    .filter((line) => line.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(line))
    .join('\n');
}

let itunesCooldownUntil = 0;

async function recognizeViaItunes(
  title: string,
  artist: string,
  duration?: number
): Promise<RecognizedTrackInfo | null> {
  if (Date.now() < itunesCooldownUntil) return null;
  const term = [artist, title].filter(Boolean).join(' ').trim();
  if (!term) return null;

  try {
    const url = `https://itunes.apple.com/search?${new URLSearchParams({
      term,
      media: 'music',
      entity: 'song',
      limit: '5',
    }).toString()}`;
    const res = await fetchWithTimeout(url);
    if (res.status === 403 || res.status === 429) {
      itunesCooldownUntil = Date.now() + 60_000;
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as {
      results?: Array<{
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        trackTimeMillis?: number;
        artworkUrl100?: string;
      }>;
    };
    const results = data.results || [];
    if (results.length === 0) return null;

    let best = results[0];
    if (duration && duration > 0) {
      let bestScore = Infinity;
      for (const item of results) {
        const itemDur = (item.trackTimeMillis || 0) / 1000;
        const diff = itemDur > 0 ? Math.abs(itemDur - duration) : 999;
        if (diff < bestScore) {
          bestScore = diff;
          best = item;
        }
      }
    }

    if (!best.trackName || !best.artistName) return null;
    return {
      title: best.trackName,
      artist: best.artistName,
      album: best.collectionName,
      duration: best.trackTimeMillis ? Math.round(best.trackTimeMillis / 1000) : undefined,
      artworkUrl: best.artworkUrl100
        ? best.artworkUrl100.replace(/100x100bb/i, '300x300bb')
        : undefined,
    };
  } catch {
    return null;
  }
}

async function recognizeViaDeezer(
  title: string,
  artist: string,
  duration?: number
): Promise<RecognizedTrackInfo | null> {
  const term = [artist, title].filter(Boolean).join(' ').trim();
  if (!term) return null;

  try {
    const res = await fetchWithTimeout(
      `https://api.lyrics.ovh/suggest/${encodeURIComponent(term)}`
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{
        title?: string;
        duration?: number;
        artist?: { name?: string };
        album?: { title?: string; cover_medium?: string };
      }>;
    };
    const list = data.data || [];
    if (list.length === 0) return null;

    let best = list[0];
    if (duration && duration > 0) {
      let bestDiff = Infinity;
      for (const item of list.slice(0, 5)) {
        const diff = item.duration ? Math.abs(item.duration - duration) : 999;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = item;
        }
      }
    }

    if (!best.title || !best.artist?.name) return null;
    return {
      title: best.title,
      artist: best.artist.name,
      album: best.album?.title,
      duration: best.duration,
      artworkUrl: best.album?.cover_medium?.replace(/^http:\/\//i, 'https://'),
    };
  } catch {
    return null;
  }
}

async function inlineArtworkAsDataUrl(url: string | undefined): Promise<string | undefined> {
  if (!url || !url.startsWith('https://')) return url;
  try {
    const res = await fetchWithTimeout(url, {}, 3500);
    if (!res.ok) return url;
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return url;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 250 * 1024) return url;
    return `data:${contentType};base64,${buf.toString('base64')}`;
  } catch {
    return url;
  }
}

async function queryLrcLibGet(params: Record<string, string>): Promise<LrcLibRecord | null> {
  try {
    const res = await fetchWithTimeout(
      `https://lrclib.net/api/get?${new URLSearchParams(params).toString()}`,
      { headers: LRCLIB_HEADERS }
    );
    if (!res.ok) return null;
    const rec = (await res.json()) as LrcLibRecord;
    if (rec && (rec.syncedLyrics || rec.plainLyrics || rec.instrumental)) {
      return rec;
    }
    return null;
  } catch {
    return null;
  }
}

async function queryLrcLibSearch(
  params: Record<string, string>,
  duration?: number
): Promise<LrcLibRecord | null> {
  try {
    const res = await fetchWithTimeout(
      `https://lrclib.net/api/search?${new URLSearchParams(params).toString()}`,
      { headers: LRCLIB_HEADERS }
    );
    if (!res.ok) return null;
    const list = (await res.json()) as LrcLibRecord[];
    if (!Array.isArray(list) || list.length === 0) return null;

    const usable = list.filter((r) => Boolean(r.syncedLyrics || r.plainLyrics));
    if (usable.length === 0) return null;

    usable.sort((a, b) => {
      const aSynced = a.syncedLyrics ? 0 : 1;
      const bSynced = b.syncedLyrics ? 0 : 1;
      if (aSynced !== bSynced) return aSynced - bSynced;
      if (duration && duration > 0) {
        const aDiff = a.duration ? Math.abs(a.duration - duration) : 999;
        const bDiff = b.duration ? Math.abs(b.duration - duration) : 999;
        return aDiff - bDiff;
      }
      return 0;
    });

    return usable[0];
  } catch {
    return null;
  }
}

async function queryNetEaseLyrics(
  title: string,
  artist: string,
  duration?: number
): Promise<{ syncedLyrics: string; plainLyrics: string } | null> {
  const query = [title, artist].filter(Boolean).join(' ').trim();
  if (!query) return null;

  try {
    const searchUrl = `https://music.163.com/api/cloudsearch/pc?${new URLSearchParams({
      s: query,
      type: '1',
      limit: '5',
    }).toString()}`;
    const searchRes = await fetchWithTimeout(searchUrl, {
      headers: {
        Referer: 'https://music.163.com/',
        'User-Agent': 'Mozilla/5.0',
      },
    });
    if (!searchRes.ok) return null;

    const searchData = (await searchRes.json()) as {
      result?: {
        songs?: Array<{
          id?: number;
          name?: string;
          dt?: number;
          ar?: Array<{ name?: string }>;
        }>;
      };
    };

    const songs = (searchData.result?.songs || []).filter(
      (s) => s.id && s.name && titlesLookRelated(s.name, title)
    );
    if (songs.length === 0) return null;

    if (duration && duration > 0) {
      songs.sort((a, b) => {
        const da = a.dt ? Math.abs(a.dt / 1000 - duration) : 999;
        const db = b.dt ? Math.abs(b.dt / 1000 - duration) : 999;
        return da - db;
      });
    }

    for (const song of songs.slice(0, 2)) {
      const lyricRes = await fetchWithTimeout(
        `https://music.163.com/api/song/lyric?id=${song.id}&lv=1&tv=-1`,
        {
          headers: {
            Referer: 'https://music.163.com/',
            'User-Agent': 'Mozilla/5.0',
          },
        }
      );
      if (!lyricRes.ok) continue;
      const lyricData = (await lyricRes.json()) as {
        lrc?: { lyric?: string };
      };
      const rawLrc = lyricData.lrc?.lyric || '';
      if (hasValidLrcLines(rawLrc)) {
        return {
          syncedLyrics: rawLrc,
          plainLyrics: stripLrcTimestamps(rawLrc),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function queryKugouLyrics(
  title: string,
  artist: string,
  duration?: number
): Promise<{ syncedLyrics: string; plainLyrics: string } | null> {
  const keyword = [artist, title].filter(Boolean).join(' - ').trim();
  if (!keyword) return null;

  try {
    const params = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword,
    });
    if (duration && duration > 0) {
      params.set('duration', String(Math.round(duration * 1000)));
    }
    const searchRes = await fetchWithTimeout(
      `https://krcs.kugou.com/search?${params.toString()}`
    );
    if (!searchRes.ok) return null;
    const searchData = (await searchRes.json()) as {
      candidates?: Array<{
        id?: string;
        accesskey?: string;
        song?: string;
        singer?: string;
        duration?: number;
      }>;
    };

    const candidates = (searchData.candidates || []).filter(
      (c) => c.id && c.accesskey && (!c.song || titlesLookRelated(c.song, title))
    );
    if (candidates.length === 0) return null;

    for (const cand of candidates.slice(0, 2)) {
      const dlRes = await fetchWithTimeout(
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
          cand.id!
        )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=lrc&charset=utf8`
      );
      if (!dlRes.ok) continue;
      const dlData = (await dlRes.json()) as { content?: string };
      if (!dlData.content) continue;
      const decoded = Buffer.from(dlData.content, 'base64').toString('utf8');
      if (hasValidLrcLines(decoded)) {
        return {
          syncedLyrics: decoded,
          plainLyrics: stripLrcTimestamps(decoded),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function queryLyricsOvh(title: string, artist: string): Promise<string | null> {
  if (!title || !artist || /^unknown(\s+artist)?$/i.test(artist)) return null;
  try {
    const res = await fetchWithTimeout(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { lyrics?: string };
    const text = (data.lyrics || '').replace(/\r\n/g, '\n').trim();
    if (text.split('\n').filter((l) => l.trim().length > 0).length < 3) {
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

let kuroshiroInitPromise: Promise<{ convert: (text: string, opts: Record<string, string>) => Promise<string> } | null> | null = null;

async function getKuroshiro() {
  if (!kuroshiroInitPromise) {
    kuroshiroInitPromise = (async () => {
      try {
        const Kuroshiro = (KuroshiroPkg as { default?: new () => unknown }).default || KuroshiroPkg;
        const KuromojiAnalyzer =
          (KuromojiPkg as { default?: new () => unknown }).default || KuromojiPkg;
        const instance = new (Kuroshiro as new () => {
          init: (analyzer: unknown) => Promise<void>;
          convert: (text: string, opts: Record<string, string>) => Promise<string>;
        })();
        await instance.init(new (KuromojiAnalyzer as new () => unknown)());
        return instance;
      } catch (err) {
        console.error('Kuroshiro init failed:', err);
        return null;
      }
    })();
  }
  return kuroshiroInitPromise;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '24mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/lyrics/romanize', async (req, res) => {
    try {
      const rawLines = Array.isArray(req.body?.lines) ? req.body.lines : [];
      const lines: string[] = rawLines
        .slice(0, 600)
        .map((item: unknown) => (typeof item === 'string' ? item : ''));

      if (lines.length === 0) {
        return res.json({ romanized: [] });
      }

      const fullText = lines.join('\n');
      const isJapanese = hasJapaneseKana(fullText);
      const kuroshiro = isJapanese ? await getKuroshiro() : null;

      const romanized = await Promise.all(
        lines.map(async (line) => {
          if (!line.trim() || !hasNonLatinScript(line)) return null;

          if (kuroshiro && /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/.test(line)) {
            try {
              const romaji = await kuroshiro.convert(line, {
                to: 'romaji',
                mode: 'spaced',
                romajiSystem: 'hepburn',
              });
              const cleaned = romaji
                .replace(/\s+([,.!?;:)"\]])/g, '$1')
                .replace(/([(\["])\s+/g, '$1')
                .replace(/\s+/g, ' ')
                .trim();
              if (cleaned && hasNonLatinScript(cleaned)) {
                return romanizeText(cleaned, { isJapanese: false }) || cleaned;
              }
              return cleaned || null;
            } catch {
              // Fall back to deterministic multi-script offline romanizer
            }
          }

          return romanizeText(line, { isJapanese }) || null;
        })
      );

      return res.json({ romanized });
    } catch (err) {
      console.error('Romanize error:', err);
      return res.status(500).json({ error: 'Failed to romanize lyrics.' });
    }
  });

  // Automatically recognize a song (iTunes Search + LRCLIB) and fetch synced/plain lyrics from LRCLIB
  app.post('/api/lyrics/fetch', async (req, res) => {
    try {
      const { title, artist, album, duration, fileName } = req.body ?? {};
      const parsed = extractTitleAndArtist(
        typeof title === 'string' ? title : '',
        typeof artist === 'string' ? artist : '',
        typeof fileName === 'string' ? fileName : ''
      );

      if (!parsed.title) {
        return res.status(400).json({ error: 'Track title or filename is required.' });
      }

      const trackDur =
        typeof duration === 'number' && Number.isFinite(duration) && duration > 0
          ? Math.round(duration)
          : undefined;
      const cleanAlbum =
        typeof album === 'string' && album.trim() && !/^local\s*import$/i.test(album.trim())
          ? album.trim()
          : '';

      // 1. If artist is missing, recognize canonical metadata first; otherwise check LRCLIB directly to avoid rate limits
      let canonicalMatch: RecognizedTrackInfo | null = null;
      if (!parsed.artist) {
        canonicalMatch =
          (await recognizeViaItunes(parsed.title, '', trackDur)) ||
          (await recognizeViaDeezer(parsed.title, '', trackDur));
      }

      let queryTitle = canonicalMatch?.title || parsed.title;
      let queryArtist = canonicalMatch?.artist || parsed.artist;

      // 2. Try LRCLIB exact /get & /search first
      let lrcMatch: LrcLibRecord | null = null;
      if (queryTitle && queryArtist) {
        const exactParams: Record<string, string> = {
          track_name: queryTitle,
          artist_name: queryArtist,
        };
        if (cleanAlbum || canonicalMatch?.album) {
          exactParams.album_name = cleanAlbum || canonicalMatch?.album || '';
        }
        if (trackDur) exactParams.duration = String(trackDur);
        lrcMatch = await queryLrcLibGet(exactParams);

        if (!lrcMatch) {
          lrcMatch = await queryLrcLibGet({
            track_name: queryTitle,
            artist_name: queryArtist,
          });
        }
      }

      if (!lrcMatch && queryTitle && queryArtist) {
        lrcMatch = await queryLrcLibSearch(
          { track_name: queryTitle, artist_name: queryArtist },
          trackDur
        );
      }

      // If LRCLIB missed and we haven't recognized canonical metadata yet, try iTunes / Deezer now
      if (!lrcMatch && !canonicalMatch) {
        canonicalMatch =
          (await recognizeViaItunes(parsed.title, parsed.artist, trackDur)) ||
          (await recognizeViaDeezer(parsed.title, parsed.artist, trackDur));
        if (canonicalMatch) {
          queryTitle = canonicalMatch.title || queryTitle;
          queryArtist = canonicalMatch.artist || queryArtist;
          lrcMatch =
            (await queryLrcLibGet({
              track_name: queryTitle,
              artist_name: queryArtist,
            })) ||
            (await queryLrcLibSearch(
              { track_name: queryTitle, artist_name: queryArtist },
              trackDur
            ));
        }
      }

      if (!lrcMatch) {
        const q = [parsed.artist, parsed.title].filter(Boolean).join(' ').trim();
        lrcMatch = await queryLrcLibSearch({ q }, trackDur);
      }

      let sourceName = 'LRCLIB';
      let syncedLyrics: string | null = lrcMatch?.syncedLyrics || null;
      let plainLyrics: string | null = lrcMatch?.plainLyrics || null;

      // 3. If LRCLIB didn't return synced lyrics, check NetEase Cloud Music & Kugou for synced .LRC
      if (!syncedLyrics) {
        const netease = await queryNetEaseLyrics(queryTitle, queryArtist, trackDur);
        if (netease) {
          syncedLyrics = netease.syncedLyrics;
          if (!plainLyrics) plainLyrics = netease.plainLyrics;
          sourceName = 'NetEase';
        }
      }

      if (!syncedLyrics) {
        const kugou = await queryKugouLyrics(queryTitle, queryArtist, trackDur);
        if (kugou) {
          syncedLyrics = kugou.syncedLyrics;
          if (!plainLyrics) plainLyrics = kugou.plainLyrics;
          sourceName = 'Kugou';
        }
      }

      // 4. Final plain-lyrics fallback via Lyrics.ovh if still no lyrics found
      if (!syncedLyrics && !plainLyrics && queryArtist) {
        const ovh = await queryLyricsOvh(queryTitle, queryArtist);
        if (ovh) {
          plainLyrics = ovh;
          sourceName = 'Lyrics.ovh';
        }
      }

      const offlineArtwork = await inlineArtworkAsDataUrl(canonicalMatch?.artworkUrl);

      const recognized: RecognizedTrackInfo = {
        title: canonicalMatch?.title || lrcMatch?.trackName || parsed.title,
        artist: canonicalMatch?.artist || lrcMatch?.artistName || parsed.artist || 'Unknown Artist',
        album: canonicalMatch?.album || lrcMatch?.albumName || cleanAlbum || undefined,
        duration: canonicalMatch?.duration || lrcMatch?.duration || trackDur,
        artworkUrl: offlineArtwork,
      };

      if (!syncedLyrics && !plainLyrics) {
        return res.json({
          found: false,
          source: 'LRCLIB / NetEase / Kugou / Lyrics.ovh',
          instrumental: Boolean(lrcMatch?.instrumental),
          recognized,
        });
      }

      return res.json({
        found: true,
        source: sourceName,
        syncedLyrics,
        plainLyrics,
        instrumental: Boolean(lrcMatch?.instrumental),
        recognized,
      });
    } catch (err) {
      console.error('Online lyrics fetch error:', err);
      return res.status(500).json({ error: 'Failed to fetch lyrics from online source.' });
    }
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EchoVault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EchoVault server:', err);
  process.exit(1);
});
