import zlib from 'node:zlib';

const LRCLIB_HEADERS = {
  'User-Agent': 'EchoVault/1.0 (https://github.com/vstube360-byte/EchoVault)',
  Accept: 'application/json',
};

const NETEASE_HEADERS = {
  Referer: 'https://music.163.com/',
  Origin: 'https://music.163.com',
  'X-Real-IP': '118.88.88.88',
  'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

const KUGOU_HEADERS = {
  Referer: 'https://www.kugou.com/',
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
};

export interface LrcLibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export interface RecognizedTrackInfo {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  artworkUrl?: string;
}

export type ServerLyricsSourceId = 'lrclib' | 'netease' | 'kugou' | 'lyricsovh';

const ORDERED_LYRICS_SOURCES: readonly ServerLyricsSourceId[] = [
  'lrclib',
  'netease',
  'kugou',
  'lyricsovh',
];

const SOURCE_LABELS: Record<ServerLyricsSourceId, string> = {
  lrclib: 'LRCLIB',
  netease: 'NetEase',
  kugou: 'Kugou',
  lyricsovh: 'Lyrics.ovh',
};

function parseValidSourceId(raw: unknown): ServerLyricsSourceId | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase() as ServerLyricsSourceId;
  return ORDERED_LYRICS_SOURCES.includes(normalized) ? normalized : null;
}

function cleanQueryText(raw: string): string {
  return raw
    .replace(/\.[^.]+$/, '')
    .replace(/^\d{1,3}[\s._-]+(?=\p{L})/u, '')
    .replace(
      /\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|audio|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\s*\d{4})?)\)/gi,
      ' '
    )
    .replace(/\[(?:official[^\]]*|lyrics?|\d{2,4}kbps|explicit|clean|hd|hq)\]/gi, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripFeaturedAndParens(raw: string): string {
  return raw
    .replace(/\((?:feat\.?|ft\.?|featuring|with)\s+[^)]*\)/gi, ' ')
    .replace(/\[(?:feat\.?|ft\.?|featuring|with)\s+[^\]]*\]/gi, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getPrimaryArtist(rawArtist: string): string {
  const cleaned = rawArtist.trim();
  if (!cleaned) return '';
  const split = cleaned.split(/\s*(?:,|&|;|\/|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bx\b)\s*/i);
  return (split[0] || cleaned).trim();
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
  timeoutMs = 5500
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
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titlesLookRelated(a: string, b: string): boolean {
  const na = normTokens(a);
  const nb = normTokens(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;

  // Compact comparison handles CJK/Korean/Japanese titles without spaces
  const ca = na.replace(/\s+/g, '');
  const cb = nb.replace(/\s+/g, '');
  if (ca.length >= 2 && cb.length >= 2 && (ca.includes(cb) || cb.includes(ca))) {
    return true;
  }

  const wordsA = new Set(na.split(' ').filter((w) => w.length > 1));
  const wordsB = nb.split(' ').filter((w) => w.length > 1);
  if (wordsA.size === 0 || wordsB.length === 0) return false;
  const overlap = wordsB.filter((w) => wordsA.has(w)).length;
  return overlap / Math.min(wordsA.size, wordsB.length) >= 0.55;
}

function hasValidLrcLines(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  if (/纯音乐[，,\s]*请欣赏/.test(lrc)) return false;
  const timedLines = lrc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(l) &&
        l.replace(/\[[^\]]+\]/g, '').trim().length > 0
    );
  return timedLines.length >= 3;
}

function hasEnhancedLrcWordTags(lrc: string | null | undefined): boolean {
  if (!lrc) return false;
  const matches = lrc.match(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g);
  return Boolean(matches && matches.length >= 3);
}

function hasValidYrcLines(yrc: string | null | undefined): boolean {
  if (!yrc) return false;
  if (/纯音乐[，,\s]*请欣赏/.test(yrc)) return false;
  const timedLines = yrc
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^\[\d+,\d+\]\(\d+,\d+,\d+\)/.test(l));
  return timedLines.length >= 3;
}

function stripLrcTimestamps(lrc: string): string {
  return lrc
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\[[^\]]+\]/g, '')
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
    )
    .filter((line) => line.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(line))
    .join('\n');
}

function stripYrcTimestamps(yrc: string): string {
  return yrc
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('{')) return '';
      return trimmed
        .replace(/^\[\d+,\d+\]/, '')
        .replace(/\(\d+,\d+,\d+\)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter((line) => line.length > 0 && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(line))
    .join('\n');
}

let itunesCooldownUntil = 0;

export async function recognizeViaItunes(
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
    const res = await fetchWithTimeout(url, {}, 4500);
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

export async function recognizeViaDeezer(
  title: string,
  artist: string,
  duration?: number
): Promise<RecognizedTrackInfo | null> {
  const term = [artist, title].filter(Boolean).join(' ').trim();
  if (!term) return null;

  try {
    const res = await fetchWithTimeout(
      `https://api.lyrics.ovh/suggest/${encodeURIComponent(term)}`,
      {},
      4500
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

const ALLOWED_ARTWORK_HOSTS = [
  'mzstatic.com',
  'dzcdn.net',
  'deezer.com',
  'is1-ssl.mzstatic.com',
  'is2-ssl.mzstatic.com',
  'is3-ssl.mzstatic.com',
  'is4-ssl.mzstatic.com',
  'is5-ssl.mzstatic.com',
];

function isAllowedArtworkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_ARTWORK_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  } catch {
    return false;
  }
}

export async function inlineArtworkAsDataUrl(url: string | undefined): Promise<string | undefined> {
  if (!url || !isAllowedArtworkUrl(url)) return undefined;
  try {
    const res = await fetchWithTimeout(url, { redirect: 'follow' }, 3500);
    if (res.url && !isAllowedArtworkUrl(res.url)) return undefined;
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
      { headers: LRCLIB_HEADERS },
      5500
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
      { headers: LRCLIB_HEADERS },
      5500
    );
    if (!res.ok) return null;
    const list = (await res.json()) as LrcLibRecord[];
    if (!Array.isArray(list) || list.length === 0) return null;

    const usable = list.filter((r) => Boolean(r.syncedLyrics || r.plainLyrics));
    if (usable.length === 0) return null;

    usable.sort((a, b) => {
      const aWord = hasEnhancedLrcWordTags(a.syncedLyrics) ? 0 : 1;
      const bWord = hasEnhancedLrcWordTags(b.syncedLyrics) ? 0 : 1;
      if (aWord !== bWord) return aWord - bWord;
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

interface NetEaseSongItem {
  id?: number;
  name?: string;
  dt?: number;
  duration?: number;
  ar?: Array<{ name?: string }>;
  artists?: Array<{ name?: string }>;
}

async function searchNetEaseSongs(query: string): Promise<NetEaseSongItem[]> {
  const endpoints = [
    `https://music.163.com/api/cloudsearch/pc?${new URLSearchParams({
      s: query,
      type: '1',
      limit: '6',
    }).toString()}`,
    `https://music.163.com/api/search/get?${new URLSearchParams({
      s: query,
      type: '1',
      limit: '6',
    }).toString()}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, { headers: NETEASE_HEADERS }, 5000);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        result?: { songs?: NetEaseSongItem[] };
      };
      const songs = data.result?.songs || [];
      if (songs.length > 0) return songs;
    } catch {
      // Try next NetEase endpoint
    }
  }
  return [];
}

async function fetchNetEaseLyricById(songId: number): Promise<{
  syncedLyrics: string | null;
  wordSyncedLyrics: string | null;
  plainLyrics: string;
} | null> {
  const endpoints = [
    `https://interface.music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`,
    `https://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1&yv=1`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, { headers: NETEASE_HEADERS }, 5000);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        lrc?: { lyric?: string };
        yrc?: { lyric?: string };
      };
      const rawLrc = data.lrc?.lyric || '';
      const rawYrc = data.yrc?.lyric || '';
      const validLrc = hasValidLrcLines(rawLrc) ? rawLrc : null;
      const validYrc = hasValidYrcLines(rawYrc) ? rawYrc : null;
      if (validYrc || validLrc) {
        return {
          syncedLyrics: validLrc,
          wordSyncedLyrics: validYrc,
          plainLyrics: validYrc
            ? stripYrcTimestamps(validYrc)
            : stripLrcTimestamps(validLrc || ''),
        };
      }
    } catch {
      // Try backup lyric host
    }
  }
  return null;
}

async function queryNetEaseLyrics(
  title: string,
  artist: string,
  duration?: number,
  options?: { preferWordLyrics?: boolean }
): Promise<{
  syncedLyrics: string | null;
  wordSyncedLyrics: string | null;
  plainLyrics: string;
} | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const maxCandidates = options?.preferWordLyrics === false ? 2 : 4;

  const queries = Array.from(
    new Set(
      [
        [title, artist].filter(Boolean).join(' ').trim(),
        [simpleTitle, primaryArtist].filter(Boolean).join(' ').trim(),
      ].filter(Boolean)
    )
  );

  let lineFallback: {
    syncedLyrics: string | null;
    wordSyncedLyrics: string | null;
    plainLyrics: string;
  } | null = null;

  for (const query of queries) {
    const rawSongs = await searchNetEaseSongs(query);
    if (rawSongs.length === 0) continue;

    const songs = rawSongs.filter(
      (s) =>
        s.id &&
        s.name &&
        (titlesLookRelated(s.name, title) || titlesLookRelated(s.name, simpleTitle))
    );
    const pool = songs.length > 0 ? songs : rawSongs.slice(0, 2);

    if (duration && duration > 0) {
      pool.sort((a, b) => {
        const aMs = a.dt ?? a.duration ?? 0;
        const bMs = b.dt ?? b.duration ?? 0;
        const da = aMs > 0 ? Math.abs(aMs / 1000 - duration) : 999;
        const db = bMs > 0 ? Math.abs(bMs / 1000 - duration) : 999;
        return da - db;
      });
    }

    for (const song of pool.slice(0, maxCandidates)) {
      if (!song.id) continue;
      const fetched = await fetchNetEaseLyricById(song.id);
      if (fetched) {
        if (fetched.wordSyncedLyrics) {
          return fetched;
        }
        if (!lineFallback) {
          lineFallback = fetched;
        }
      }
    }

    if (lineFallback && options?.preferWordLyrics === false) {
      return lineFallback;
    }
  }

  return lineFallback;
}

interface KugouCandidate {
  id?: string;
  accesskey?: string;
  song?: string;
  singer?: string;
  duration?: number;
}

async function searchKugouCandidates(
  keyword: string,
  duration?: number
): Promise<KugouCandidate[]> {
  const params = new URLSearchParams({
    ver: '1',
    man: 'yes',
    client: 'mobi',
    keyword,
  });
  if (duration && duration > 0) {
    params.set('duration', String(Math.round(duration * 1000)));
  }

  const endpoints = [
    `https://krcs.kugou.com/search?${params.toString()}`,
    `https://lyrics.kugou.com/search?${params.toString()}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, { headers: KUGOU_HEADERS }, 5000);
      if (!res.ok) continue;
      const data = (await res.json()) as { candidates?: KugouCandidate[] };
      if (Array.isArray(data.candidates) && data.candidates.length > 0) {
        return data.candidates;
      }
    } catch {
      // Try backup Kugou host
    }
  }
  return [];
}

const KRC_KEY = Buffer.from([
  0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
  0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
]);

function decodeKrcToYrc(krcBase64: string): { yrc: string; plain: string } | null {
  try {
    const raw = Buffer.from(krcBase64, 'base64');
    if (raw.length < 16) return null;
    if (raw[0] !== 0x6b || raw[1] !== 0x72 || raw[2] !== 0x63 || raw[3] !== 0x31) {
      return null;
    }
    const encrypted = raw.subarray(4);
    const xored = Buffer.allocUnsafe(encrypted.length);
    for (let i = 0; i < encrypted.length; i++) {
      xored[i] = encrypted[i] ^ KRC_KEY[i % 16];
    }
    const inflated = zlib.inflateSync(xored).toString('utf8');
    const yrcLines: string[] = [];
    const plainLines: string[] = [];
    const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;

    for (const rawLine of inflated.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      const lm = trimmed.match(/^\[(\d+),(\d+)\](.*)$/);
      if (!lm) continue;
      const lineStart = parseInt(lm[1], 10);
      const lineDur = parseInt(lm[2], 10);
      const body = lm[3] || '';
      if (!body.trim()) continue;

      const words: string[] = [];
      let plainLine = '';
      wordRe.lastIndex = 0;
      let wm: RegExpExecArray | null;
      while ((wm = wordRe.exec(body)) !== null) {
        const offsetMs = parseInt(wm[1], 10);
        const wDur = Math.max(20, parseInt(wm[2], 10));
        const txt = wm[3];
        if (!txt) continue;
        words.push(`(${lineStart + offsetMs},${wDur},0)${txt}`);
        plainLine += txt;
      }

      const cleanPlain = plainLine.replace(/\s+/g, ' ').trim();
      if (words.length > 0 && cleanPlain && !/^(作词|作曲|编曲|制作人)\s*[:：]/.test(cleanPlain)) {
        yrcLines.push(`[${lineStart},${Math.max(100, lineDur)}]${words.join('')}`);
        plainLines.push(cleanPlain);
      }
    }

    if (yrcLines.length < 3) return null;
    return { yrc: yrcLines.join('\n'), plain: plainLines.join('\n') };
  } catch {
    return null;
  }
}

async function queryKugouWordLyrics(
  title: string,
  artist: string,
  duration?: number
): Promise<{ wordSyncedLyrics: string; plainLyrics: string } | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const keywords = Array.from(
    new Set(
      [
        [artist, title].filter(Boolean).join(' - ').trim(),
        [primaryArtist, simpleTitle].filter(Boolean).join(' - ').trim(),
        simpleTitle,
      ].filter(Boolean)
    )
  );

  for (const keyword of keywords) {
    const rawCandidates = await searchKugouCandidates(keyword, duration);
    if (rawCandidates.length === 0) continue;

    const candidates = rawCandidates.filter(
      (c) =>
        c.id &&
        c.accesskey &&
        (!c.song || titlesLookRelated(c.song, title) || titlesLookRelated(c.song, simpleTitle))
    );
    if (candidates.length === 0) continue;

    if (duration && duration > 0) {
      candidates.sort((a, b) => {
        const da = a.duration ? Math.abs(a.duration / 1000 - duration) : 999;
        const db = b.duration ? Math.abs(b.duration / 1000 - duration) : 999;
        return da - db;
      });
    }

    for (const cand of candidates.slice(0, 3)) {
      try {
        const dlRes = await fetchWithTimeout(
          `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
            cand.id!
          )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=krc&charset=utf8`,
          { headers: KUGOU_HEADERS },
          5000
        );
        if (!dlRes.ok) continue;
        const dlData = (await dlRes.json()) as { content?: string };
        if (!dlData.content) continue;
        const decoded = decodeKrcToYrc(dlData.content);
        if (decoded) {
          return {
            wordSyncedLyrics: decoded.yrc,
            plainLyrics: decoded.plain,
          };
        }
      } catch {
        // Try next candidate
      }
    }
  }

  return null;
}

async function queryKugouLyrics(
  title: string,
  artist: string,
  duration?: number
): Promise<{ syncedLyrics: string; plainLyrics: string } | null> {
  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;
  const keywords = Array.from(
    new Set(
      [
        [artist, title].filter(Boolean).join(' - ').trim(),
        [primaryArtist, simpleTitle].filter(Boolean).join(' - ').trim(),
        simpleTitle,
      ].filter(Boolean)
    )
  );

  for (const keyword of keywords) {
    const rawCandidates = await searchKugouCandidates(keyword, duration);
    if (rawCandidates.length === 0) continue;

    const candidates = rawCandidates.filter(
      (c) =>
        c.id &&
        c.accesskey &&
        (!c.song || titlesLookRelated(c.song, title) || titlesLookRelated(c.song, simpleTitle))
    );
    if (candidates.length === 0) continue;

    for (const cand of candidates.slice(0, 2)) {
      try {
        const dlRes = await fetchWithTimeout(
          `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(
            cand.id!
          )}&accesskey=${encodeURIComponent(cand.accesskey!)}&fmt=lrc&charset=utf8`,
          { headers: KUGOU_HEADERS },
          5000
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
      } catch {
        // Try next candidate
      }
    }
  }

  return null;
}

function cleanLyricsOvhText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/^Paroles de la chanson .+?\n+/i, '')
    .trim();
}

async function queryLyricsOvh(title: string, artist: string): Promise<string | null> {
  if (!title || !artist || /^unknown(\s+artist)?$/i.test(artist)) return null;

  const primaryArtist = getPrimaryArtist(artist);
  const simpleTitle = stripFeaturedAndParens(title) || title;

  const pairs: Array<[string, string]> = [[artist, title]];
  if (primaryArtist !== artist || simpleTitle !== title) {
    pairs.push([primaryArtist, simpleTitle]);
  }

  for (const [a, t] of pairs) {
    if (!a || !t) continue;
    try {
      const res = await fetchWithTimeout(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`,
        { headers: { Accept: 'application/json' } },
        5500
      );
      if (!res.ok) continue;
      const data = (await res.json()) as { lyrics?: string };
      const text = cleanLyricsOvhText(data.lyrics || '');
      if (text.split('\n').filter((l) => l.trim().length > 0).length >= 3) {
        return text;
      }
    } catch {
      // Try next variant
    }
  }

  return null;
}

interface SourceLookupResult {
  sourceId: ServerLyricsSourceId;
  sourceName: string;
  wordSyncedLyrics: string | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  instrumental: boolean;
  lrcMatch?: LrcLibRecord | null;
}

function isReasonableLrcMatch(
  candidate: LrcLibRecord,
  refTitle: string,
  refDuration?: number
): boolean {
  if (candidate.trackName && refTitle && !titlesLookRelated(candidate.trackName, refTitle)) {
    return false;
  }
  if (refDuration && refDuration > 0 && candidate.duration && candidate.duration > 0) {
    if (Math.abs(candidate.duration - refDuration) > 10) return false;
  }
  return true;
}

async function runLrcLibLookup(ctx: {
  parsedTitle: string;
  parsedArtist: string;
  queryTitle: string;
  queryArtist: string;
  cleanAlbum: string;
  trackDur?: number;
  preferWordLyrics: boolean;
  canonicalMatch: RecognizedTrackInfo | null;
}): Promise<{ result: SourceLookupResult; canonicalMatch: RecognizedTrackInfo | null }> {
  let { queryTitle, queryArtist, canonicalMatch } = ctx;
  let lrcMatch: LrcLibRecord | null = null;

  const simpleTitle = stripFeaturedAndParens(queryTitle) || queryTitle;
  const primaryArtist = getPrimaryArtist(queryArtist) || queryArtist;

  if (queryTitle && queryArtist) {
    const exactParams: Record<string, string> = {
      track_name: queryTitle,
      artist_name: queryArtist,
    };
    if (ctx.cleanAlbum || canonicalMatch?.album) {
      exactParams.album_name = ctx.cleanAlbum || canonicalMatch?.album || '';
    }
    if (ctx.trackDur) exactParams.duration = String(ctx.trackDur);
    lrcMatch = await queryLrcLibGet(exactParams);

    if (!lrcMatch) {
      lrcMatch = await queryLrcLibGet({
        track_name: queryTitle,
        artist_name: queryArtist,
      });
    }
  }

  // Upgrade to enhanced word-synced LRC when the exact /get hit only has line/plain lyrics
  if (ctx.preferWordLyrics && lrcMatch && !hasEnhancedLrcWordTags(lrcMatch.syncedLyrics) && queryTitle && queryArtist) {
    const wordCandidate = await queryLrcLibSearch(
      { track_name: queryTitle, artist_name: queryArtist },
      ctx.trackDur
    );
    if (
      wordCandidate &&
      hasEnhancedLrcWordTags(wordCandidate.syncedLyrics) &&
      isReasonableLrcMatch(wordCandidate, queryTitle, ctx.trackDur)
    ) {
      lrcMatch = wordCandidate;
    }
  }

  if (!lrcMatch && queryTitle && queryArtist) {
    lrcMatch = await queryLrcLibSearch(
      { track_name: queryTitle, artist_name: queryArtist },
      ctx.trackDur
    );
  }

  if (!lrcMatch && (simpleTitle !== queryTitle || primaryArtist !== queryArtist) && simpleTitle && primaryArtist) {
    lrcMatch =
      (await queryLrcLibSearch(
        { track_name: simpleTitle, artist_name: primaryArtist },
        ctx.trackDur
      )) ||
      (await queryLrcLibGet({
        track_name: simpleTitle,
        artist_name: primaryArtist,
      }));
  }

  if (!lrcMatch && !canonicalMatch) {
    canonicalMatch =
      (await recognizeViaItunes(ctx.parsedTitle, ctx.parsedArtist, ctx.trackDur)) ||
      (await recognizeViaDeezer(ctx.parsedTitle, ctx.parsedArtist, ctx.trackDur));
    if (canonicalMatch) {
      queryTitle = canonicalMatch.title || queryTitle;
      queryArtist = canonicalMatch.artist || queryArtist;
      lrcMatch =
        (await queryLrcLibSearch(
          { track_name: queryTitle, artist_name: queryArtist },
          ctx.trackDur
        )) ||
        (await queryLrcLibGet({
          track_name: queryTitle,
          artist_name: queryArtist,
        }));
    }
  }

  if (!lrcMatch || (ctx.preferWordLyrics && !hasEnhancedLrcWordTags(lrcMatch.syncedLyrics))) {
    const q = [primaryArtist || ctx.parsedArtist, simpleTitle || ctx.parsedTitle]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (q) {
      const qCandidate = await queryLrcLibSearch({ q }, ctx.trackDur);
      if (qCandidate) {
        if (!lrcMatch) {
          lrcMatch = qCandidate;
        } else if (
          ctx.preferWordLyrics &&
          hasEnhancedLrcWordTags(qCandidate.syncedLyrics) &&
          isReasonableLrcMatch(qCandidate, queryTitle || ctx.parsedTitle, ctx.trackDur)
        ) {
          lrcMatch = qCandidate;
        }
      }
    }
  }

  const syncedLyrics = lrcMatch?.syncedLyrics || null;
  return {
    canonicalMatch,
    result: {
      sourceId: 'lrclib',
      sourceName: SOURCE_LABELS.lrclib,
      wordSyncedLyrics: hasEnhancedLrcWordTags(syncedLyrics) ? syncedLyrics : null,
      syncedLyrics,
      plainLyrics: lrcMatch?.plainLyrics || null,
      instrumental: Boolean(lrcMatch?.instrumental),
      lrcMatch,
    },
  };
}

export async function fetchOnlineLyricsPayload(input: {
  title?: unknown;
  artist?: unknown;
  album?: unknown;
  duration?: unknown;
  fileName?: unknown;
  preferredSource?: unknown;
  sourceOnly?: unknown;
  preferWordLyrics?: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const startedAt = Date.now();
  const MAX_BUDGET_MS = 24_000;

  const {
    title,
    artist,
    album,
    duration,
    fileName,
    preferredSource,
    sourceOnly,
    preferWordLyrics: rawPreferWord,
  } = input ?? {};
  const parsed = extractTitleAndArtist(
    typeof title === 'string' ? title.slice(0, 300) : '',
    typeof artist === 'string' ? artist.slice(0, 300) : '',
    typeof fileName === 'string' ? fileName.slice(0, 300) : ''
  );

  if (!parsed.title) {
    return {
      status: 400,
      body: { error: 'Track title or filename is required.' },
    };
  }

  const validPreferred = parseValidSourceId(preferredSource) ?? 'lrclib';
  const strictSingleSource = sourceOnly === true;
  const preferWordLyrics = rawPreferWord !== false;

  const sourcesToTry: ServerLyricsSourceId[] = strictSingleSource
    ? [validPreferred]
    : [validPreferred, ...ORDERED_LYRICS_SOURCES.filter((s) => s !== validPreferred)];

  const trackDur =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? Math.round(duration)
      : undefined;
  const cleanAlbum =
    typeof album === 'string' && album.trim() && !/^local\s*import$/i.test(album.trim())
      ? album.trim().slice(0, 300)
      : '';

  let canonicalMatch: RecognizedTrackInfo | null = null;
  if (!parsed.artist) {
    canonicalMatch =
      (await recognizeViaItunes(parsed.title, '', trackDur)) ||
      (await recognizeViaDeezer(parsed.title, '', trackDur));
  }

  let queryTitle = canonicalMatch?.title || parsed.title;
  let queryArtist = canonicalMatch?.artist || parsed.artist;

  const triedSources: ServerLyricsSourceId[] = [];
  let lrcMatch: LrcLibRecord | null = null;
  let instrumental = false;
  let bestWordSynced: SourceLookupResult | null = null;
  let bestSynced: SourceLookupResult | null = null;
  let bestPlain: SourceLookupResult | null = null;

  for (const sourceId of sourcesToTry) {
    const elapsed = Date.now() - startedAt;
    if (triedSources.length > 0 && elapsed > MAX_BUDGET_MS) {
      break;
    }
    if (bestSynced && elapsed > 9500) {
      break;
    }

    triedSources.push(sourceId);

    if (sourceId === 'lrclib') {
      const outcome = await runLrcLibLookup({
        parsedTitle: parsed.title,
        parsedArtist: parsed.artist,
        queryTitle,
        queryArtist,
        cleanAlbum,
        trackDur,
        preferWordLyrics,
        canonicalMatch,
      });
      if (outcome.canonicalMatch) {
        canonicalMatch = outcome.canonicalMatch;
        queryTitle = canonicalMatch.title || queryTitle;
        queryArtist = canonicalMatch.artist || queryArtist;
      }
      if (outcome.result.lrcMatch) lrcMatch = outcome.result.lrcMatch;
      if (outcome.result.instrumental) instrumental = true;

      if (outcome.result.wordSyncedLyrics) {
        bestWordSynced = outcome.result;
        break;
      }
      if (outcome.result.syncedLyrics) {
        if (!bestSynced) bestSynced = outcome.result;
        if (!preferWordLyrics || strictSingleSource) break;
      }
      if (outcome.result.plainLyrics && !bestPlain) {
        bestPlain = outcome.result;
      }
      continue;
    }

    if (sourceId === 'netease') {
      const netease = await queryNetEaseLyrics(queryTitle, queryArtist, trackDur, {
        preferWordLyrics,
      });
      if (netease) {
        const resObj: SourceLookupResult = {
          sourceId: 'netease',
          sourceName: SOURCE_LABELS.netease,
          wordSyncedLyrics: netease.wordSyncedLyrics,
          syncedLyrics: netease.syncedLyrics,
          plainLyrics: netease.plainLyrics,
          instrumental: false,
        };
        if (netease.wordSyncedLyrics) {
          bestWordSynced = resObj;
          break;
        }
        if (netease.syncedLyrics && !bestSynced) {
          bestSynced = resObj;
        }
        if (!preferWordLyrics || strictSingleSource) break;
      }
      continue;
    }

    if (sourceId === 'kugou') {
      if (bestSynced && preferWordLyrics && !strictSingleSource) {
        // Skip extra round-trip if we already have synced lyrics and only word-sync is desired via KRC
        const kugouWordFast = await queryKugouWordLyrics(queryTitle, queryArtist, trackDur);
        if (kugouWordFast?.wordSyncedLyrics) {
          bestWordSynced = {
            sourceId: 'kugou',
            sourceName: SOURCE_LABELS.kugou,
            wordSyncedLyrics: kugouWordFast.wordSyncedLyrics,
            syncedLyrics: null,
            plainLyrics: kugouWordFast.plainLyrics,
            instrumental: false,
          };
          break;
        }
        continue;
      }
      if (preferWordLyrics) {
        const kugouWord = await queryKugouWordLyrics(queryTitle, queryArtist, trackDur);
        if (kugouWord?.wordSyncedLyrics) {
          bestWordSynced = {
            sourceId: 'kugou',
            sourceName: SOURCE_LABELS.kugou,
            wordSyncedLyrics: kugouWord.wordSyncedLyrics,
            syncedLyrics: null,
            plainLyrics: kugouWord.plainLyrics,
            instrumental: false,
          };
          break;
        }
      }
      const kugou = await queryKugouLyrics(queryTitle, queryArtist, trackDur);
      if (kugou) {
        const isWord = hasEnhancedLrcWordTags(kugou.syncedLyrics);
        const resObj: SourceLookupResult = {
          sourceId: 'kugou',
          sourceName: SOURCE_LABELS.kugou,
          wordSyncedLyrics: isWord ? kugou.syncedLyrics : null,
          syncedLyrics: kugou.syncedLyrics,
          plainLyrics: kugou.plainLyrics,
          instrumental: false,
        };
        if (isWord) {
          bestWordSynced = resObj;
          break;
        }
        if (!bestSynced) bestSynced = resObj;
        if (!preferWordLyrics || strictSingleSource) break;
      }
      continue;
    }

    if (sourceId === 'lyricsovh') {
      if (bestSynced) {
        continue;
      }
      if (!queryArtist && !canonicalMatch) {
        canonicalMatch =
          (await recognizeViaItunes(parsed.title, parsed.artist, trackDur)) ||
          (await recognizeViaDeezer(parsed.title, parsed.artist, trackDur));
        if (canonicalMatch) {
          queryTitle = canonicalMatch.title || queryTitle;
          queryArtist = canonicalMatch.artist || queryArtist;
        }
      }
      if (queryArtist) {
        const ovh = await queryLyricsOvh(queryTitle, queryArtist);
        if (ovh && !bestPlain) {
          bestPlain = {
            sourceId: 'lyricsovh',
            sourceName: SOURCE_LABELS.lyricsovh,
            wordSyncedLyrics: null,
            syncedLyrics: null,
            plainLyrics: ovh,
            instrumental: false,
          };
          if (strictSingleSource) break;
        }
      }
      continue;
    }
  }

  const winning = bestWordSynced || bestSynced || bestPlain;
  const offlineArtwork = await inlineArtworkAsDataUrl(canonicalMatch?.artworkUrl);

  const recognized: RecognizedTrackInfo = {
    title: canonicalMatch?.title || lrcMatch?.trackName || parsed.title,
    artist: canonicalMatch?.artist || lrcMatch?.artistName || parsed.artist || 'Unknown Artist',
    album: canonicalMatch?.album || lrcMatch?.albumName || cleanAlbum || undefined,
    duration: canonicalMatch?.duration || lrcMatch?.duration || trackDur,
    artworkUrl: offlineArtwork,
  };

  if (
    !winning ||
    (!winning.wordSyncedLyrics && !winning.syncedLyrics && !winning.plainLyrics)
  ) {
    return {
      status: 200,
      body: {
        found: false,
        source: triedSources.map((s) => SOURCE_LABELS[s]).join(' / '),
        sourceId: validPreferred,
        triedSources,
        instrumental,
        recognized,
      },
    };
  }

  const syncMode = winning.wordSyncedLyrics
    ? 'word'
    : winning.syncedLyrics
      ? 'line'
      : 'plain';

  return {
    status: 200,
    body: {
      found: true,
      source: winning.sourceName,
      sourceId: winning.sourceId,
      triedSources,
      syncMode,
      wordSyncedLyrics: winning.wordSyncedLyrics,
      syncedLyrics: winning.syncedLyrics,
      plainLyrics: winning.plainLyrics,
      instrumental,
      recognized,
    },
  };
}
