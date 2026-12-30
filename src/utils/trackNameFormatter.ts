import type { TrackRecord } from '../types/music';

export interface FormattedTrackNameResult {
  title: string;
  artist: string;
  changed: boolean;
  titleChanged: boolean;
  artistChanged: boolean;
  removedParts: string[];
}

// Creative/musical descriptors that must ALWAYS be preserved
const PRESERVED_VARIANT_REGEX =
  /\b(slow(?:ed)?|reverb|sped\s*up|speed\s*up|nightcore|daycore|chopped|screwed|pitched|pitch|8d|16d|bass\s*boost(?:ed)?|remix(?:ed)?|bootleg|flip|mashup|rework|refix|vip|dub|club\s*mix|extended|radio\s*edit|acoustic|live|unplugged|cover|instrumental|karaoke|a\s*capp?ella|demo|orchestral|piano|guitar|strings|lofi|lo[-\s]?fi|phonk|synthwave|vaporwave|feat\.?|ft\.?|with|remaster(?:ed)?|deluxe|bonus|interlude|intro|outro|reprise|part|pt\.?|chapter|mix|edit)\b/i;

// Pure noise phrases safe to remove whether standalone in brackets or trailing after | / -
const NOISE_PHRASE_PATTERNS: RegExp[] = [
  // TV / Anime / Size / Length version tags (user's core request)
  /\btv[\s_-]*size(?:\s*(?:ver(?:sion)?\.?|edit))?\b/gi,
  /\btv[\s_-]*(?:ver(?:sion)?\.?|edit)\b/gi,
  /\banime[\s_-]*(?:size|ver(?:sion)?\.?|edit)\b/gi,
  /\b(?:short|full|game|movie|film|broadcast|web|promo|stream)[\s_-]*(?:size|ver(?:sion)?\.?)\b/gi,
  /\b(?:op|ed|opening|ending)[\s_-]*(?:size|ver(?:sion)?\.?)\b/gi,

  // Official / Video / Audio / Upload clutter
  /\bofficial\s+(?:music\s+)?(?:lyric(?:s)?\s+)?(?:audio|video|mv|pv|visuali[sz]er|hd|4k|8k|stream|release|track|channel|hq)\b/gi,
  /\bofficial\s+hd\s+(?:audio|video)\b/gi,
  /\b(?:music|lyric(?:s)?)\s+video\b/gi,
  /\blyric(?:s)?\s*(?:sub|eng|romaji|video|hd|4k)?\b/gi,
  /\bofficial\b/gi,
  /\bvisuali[sz]er\b/gi,
  /\b(?:m\/?v|p\/?v)\b/gi,
  /\b(?:eng(?:lish)?\s*sub(?:bed)?|sub(?:bed)?\s*eng|romaji\s*sub|cc)\b/gi,
  /\bauto[-\s]?generated\b/gi,
  /\bfree\s+download\b/gi,
  /\b(?:no\s+copyright|copyright\s+free|royalty\s+free)\b/gi,
  /\bncs\s+release\b/gi,
  /\btopic\b/gi,
  /\bvevo\b/gi,
  /\b(?:out\s+now|hq\s+audio|hd\s+audio|audio\s+only)\b/gi,

  // Quality / codec / downloader tags
  /\b(?:1080p|720p|480p|360p|2160p|4k|8k|60fps|hdr)\b/gi,
  /\b(?:320|256|192|128)\s*(?:kbps|k)\b/gi,
  /\b(?:mp3|flac|m4a|wav|ogg|opus|aac|webm|lossless|hi[-\s]?res)\b/gi,
  /\b(?:mp3[_\s-]*320k?|y2mate(?:\.com)?|ytmp3(?:\.[a-z]+)?|spotdown(?:\.[a-z]+)?|savemp3(?:\.[a-z]+)?|ssyoutube(?:\.[a-z]+)?|www\.[a-z0-9.-]+)\b/gi,
  /\b[a-z0-9-]+\.(?:com|net|org|io|co|me|to|cc|tv|ru)\b/gi,
  /\bexplicit\b/gi,
];

// Standalone single-word junk ONLY safe when it is the entire bracketed/trailing tag
const STANDALONE_NOISE_REGEX =
  /^(?:audio|video|clip|hd|hq|mv|pv|lyrics?|official|sub|subbed|cc|explicit|clean|single\s+ver(?:sion)?\.?|ver\.?|version|full|short|tv|anime|topic|vevo|download|new|original)$/i;

const SMALL_WORDS = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'for', 'nor', 'of', 'in', 'on', 'at', 'to', 'by', 'from', 'with', 'as', 'vs', 'vs.', 'x',
]);

function normalizeFullwidthBrackets(text: string): string {
  return text
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/［/g, '[')
    .replace(/］/g, ']')
    .replace(/【/g, '[')
    .replace(/】/g, ']')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ');
}

function cleanNoiseFromSegment(raw: string): { cleaned: string; removed: boolean } {
  let text = raw.trim();
  if (!text) return { cleaned: '', removed: true };

  // Check if entire segment is pure standalone noise
  if (STANDALONE_NOISE_REGEX.test(text)) {
    return { cleaned: '', removed: true };
  }

  let changed = false;
  for (const re of NOISE_PHRASE_PATTERNS) {
    re.lastIndex = 0;
    const next = text.replace(re, ' ');
    if (next !== text) {
      changed = true;
      text = next;
    }
  }

  // Strip stray "audio"/"video"/"hd"/"hq" words inside mixed tags while preserving "8D Audio", "16D Audio", "3D Audio", "Spatial Audio"
  const nextWithoutAudioNoise = text.replace(
    /(?<!\b(?:8d|16d|3d|spatial|binaural|dolby|atmos)\s)\b(?:audio|video|hd|hq)\b/gi,
    ' '
  );
  if (nextWithoutAudioNoise !== text) {
    changed = true;
    text = nextWithoutAudioNoise;
  }

  // Collapse leftover separators/punctuation inside the tag
  text = text
    .replace(/^[\s\-–—_.,:;+/|]+/, '')
    .replace(/[\s\-–—_.,:;+/|]+$/, '')
    .replace(/\s*[|·•]\s*(?=[|·•]|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Handle dangling "ver." / "version" / "size" left behind after removing "TV size" etc.
  if (
    !text ||
    /^(?:ver(?:sion)?\.?|size|edit|official|audio|video|hd|hq|mv|pv|lyrics?)$/i.test(text)
  ) {
    if (changed || STANDALONE_NOISE_REGEX.test(text)) {
      return { cleaned: '', removed: true };
    }
  }

  // If the segment had noise stripped AND still contains a preserved variant (e.g. "Slowed + Reverb"),
  // keep the cleaned variant! Otherwise, if nothing meaningful remains, drop it.
  if (changed && !PRESERVED_VARIANT_REGEX.test(text) && text.length <= 2) {
    return { cleaned: '', removed: true };
  }

  return { cleaned: text, removed: changed && text !== raw.trim() };
}

function smartFormatCase(text: string): string {
  const letters = text.match(/[A-Za-z]/g) || [];
  if (letters.length < 3) return text;

  const upperCount = letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase()).length;
  const lowerCount = letters.length - upperCount;

  // Only re-case when the string is ALL lowercase or ALL UPPERCASE (preserve intentional mixed case like iPhone, m83, BTS, Lo-Fi)
  const isAllLower = upperCount === 0;
  const isAllUpper = lowerCount === 0 && letters.length >= 4;
  if (!isAllLower && !isAllUpper) return text;

  let wordIdx = 0;
  const tokens = text.split(/(\s+|\(|\[|\)|\]|\s[-–—]\s|\/|\+)/);
  const wordTokenIndices = tokens
    .map((tok, i) => (/[A-Za-z]/.test(tok) ? i : -1))
    .filter((i) => i >= 0);
  const lastWordTokenIdx = wordTokenIndices[wordTokenIndices.length - 1] ?? -1;

  return tokens
    .map((tok, i) => {
      if (!/[A-Za-z]/.test(tok)) return tok;
      const lower = tok.toLowerCase();
      // Keep common acronyms crisp
      if (/^(?:dj|tv|mv|pv|ep|lp|id|ok|uk|us|nyc|la|8d|vip|r&b|edm|ost)$/i.test(lower)) {
        wordIdx++;
        return lower.toUpperCase();
      }
      if (/^lofi$/i.test(lower)) {
        wordIdx++;
        return 'Lo-Fi';
      }
      if (/^feat\.?$/i.test(lower)) {
        wordIdx++;
        return lower.endsWith('.') ? 'feat.' : 'feat';
      }
      if (/^ft\.?$/i.test(lower)) {
        wordIdx++;
        return lower.endsWith('.') ? 'ft.' : 'ft';
      }

      const prevTok = i > 0 ? tokens[i - 1] : '';
      const startsGroup = prevTok === '(' || prevTok === '[' || /^[-–—]$/.test(prevTok.trim());
      const isFirst = wordIdx === 0 || startsGroup;
      const isLast = i === lastWordTokenIdx;
      wordIdx++;

      if (!isFirst && !isLast && SMALL_WORDS.has(lower)) {
        return lower;
      }

      // Capitalize first letter (and after hyphen for compound words like "Lo-Fi")
      return lower.replace(/(^|[-'])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
    })
    .join('');
}

function cleanupTrailingSeparators(text: string): string {
  return text
    .replace(/\s{2,}/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\[\s*\]/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[\s\-–—_|·•]+/, '')
    .replace(/[\s\-–—_|·•]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function stripFileNoisePrefix(text: string): string {
  let out = text.trim();
  // Remove trailing audio file extension accidentally left in title
  out = out.replace(/\.(?:mp3|flac|wav|m4a|ogg|opus|aac|webm)$/i, '').trim();
  // Remove leading track number prefixes like "01 - ", "02. ", "03_"
  out = out.replace(/^\d{1,3}\s*[-–—._]\s*/, '').trim();
  // Convert underscore-separated titles into spaces when underscores replace spaces
  const underscoreCount = (out.match(/_/g) || []).length;
  const spaceCount = (out.match(/\s/g) || []).length;
  if (underscoreCount >= 1 && spaceCount <= Math.max(0, Math.floor(underscoreCount / 2))) {
    out = out.replace(/_+/g, ' ');
  }
  // Remove trailing bare codec/bitrate tags like " 320kbps", " 128k", " flac", " mp3"
  out = out.replace(/[\s\-–—]+(?:(?:320|256|192|128)\s*(?:kbps|k)|mp3|flac|m4a|wav|ogg|opus|aac|lossless|hi[-\s]?res)\s*$/i, '');
  return out.trim();
}

/**
 * Formats a song's title (and optionally recovers/cleans the artist) to its original
 * clean formatted name, removing broadcast/size/upload noise like "(TV size ver.)"
 * or "[Official Music Video]" while preserving creative variants such as
 * "(Slowed + Reverb)", "(Remix)", "(Sped Up)", "(Live)", "(Acoustic)", etc.
 */
export function formatTrackName(
  input: Pick<TrackRecord, 'title' | 'artist'> & { fileName?: string }
): FormattedTrackNameResult {
  const originalTitle = input.title.trim();
  const originalArtist = (input.artist || 'Unknown Artist').trim() || 'Unknown Artist';
  const removedParts: string[] = [];

  let workingTitle = originalTitle;
  if (!workingTitle && input.fileName) {
    workingTitle = input.fileName;
  }

  workingTitle = normalizeFullwidthBrackets(workingTitle);
  workingTitle = stripFileNoisePrefix(workingTitle);

  let workingArtist = normalizeFullwidthBrackets(originalArtist);
  workingArtist = workingArtist.replace(/\s*-\s*topic$/i, '').replace(/\s*vevo$/i, '').trim();
  if (/^unknown(\s+artist)?$/i.test(workingArtist)) {
    workingArtist = 'Unknown Artist';
  }

  // If artist is unknown and title contains "Artist - Title", split cleanly
  if (workingArtist === 'Unknown Artist') {
    const dashParts = workingTitle.split(/\s+[-–—]\s+/);
    if (dashParts.length >= 2) {
      const candidateArtist = dashParts[0].trim();
      const candidateTitle = dashParts.slice(1).join(' - ').trim();
      if (
        candidateArtist &&
        candidateTitle &&
        !PRESERVED_VARIANT_REGEX.test(candidateArtist) &&
        !STANDALONE_NOISE_REGEX.test(candidateArtist)
      ) {
        workingArtist = candidateArtist;
        workingTitle = candidateTitle;
      }
    }
  }

  // 1. Clean trailing pipe/dash promo segments ONLY if they contain noise & no preserved creative tag
  // e.g. "Unravel | Official Music Video" -> "Unravel"
  // e.g. "Unravel | Slowed + Reverb" -> preserved!
  const pipeSegments = workingTitle.split(/\s*\|\s*/);
  if (pipeSegments.length > 1) {
    const keptSegments: string[] = [pipeSegments[0]];
    for (let i = 1; i < pipeSegments.length; i++) {
      const seg = pipeSegments[i].trim();
      const { cleaned, removed } = cleanNoiseFromSegment(seg);
      if (removed && !cleaned) {
        removedParts.push(`| ${seg}`);
      } else if (removed && cleaned) {
        removedParts.push(seg);
        keptSegments.push(cleaned);
      } else if (seg) {
        keptSegments.push(seg);
      }
    }
    workingTitle = keptSegments.join(' | ');
  }

  // 2. Clean bracketed/parenthesized segments (...) and [...]
  workingTitle = workingTitle.replace(/([(\[])([^()\[\]]+)([)\]])/g, (full, open: string, inner: string, close: string) => {
    // Only process matching pairs
    const isMatched = (open === '(' && close === ')') || (open === '[' && close === ']');
    if (!isMatched) return full;

    const { cleaned, removed } = cleanNoiseFromSegment(inner);
    if (!removed) return full;

    if (!cleaned) {
      removedParts.push(full.trim());
      return ' ';
    }

    // Preserved creative text remained inside (e.g. "(Official Slowed + Reverb Audio)" -> "(Slowed + Reverb)")
    removedParts.push(inner.trim());
    return `${open}${cleaned}${close}`;
  });

  // 3. Clean trailing " - TV Size Ver." / " - Official Audio" segments (keeping creative suffixes like " - Slowed + Reverb")
  const dashSegments = workingTitle.split(/\s+[-–—]\s+/);
  if (dashSegments.length > 1) {
    const keptDash: string[] = [dashSegments[0]];
    for (let i = 1; i < dashSegments.length; i++) {
      const seg = dashSegments[i].trim();
      const { cleaned, removed } = cleanNoiseFromSegment(seg);
      if (removed && !cleaned) {
        removedParts.push(`- ${seg}`);
      } else if (removed && cleaned) {
        removedParts.push(seg);
        keptDash.push(cleaned);
      } else if (seg) {
        keptDash.push(seg);
      }
    }
    workingTitle = keptDash.join(' - ');
  }

  workingTitle = cleanupTrailingSeparators(workingTitle);

  // Guard: never produce an empty title
  if (!workingTitle) {
    workingTitle = originalTitle || 'Untitled Track';
  } else {
    workingTitle = smartFormatCase(workingTitle);
  }

  if (workingArtist !== 'Unknown Artist') {
    workingArtist = cleanupTrailingSeparators(workingArtist);
    workingArtist = smartFormatCase(workingArtist);
  } else {
    workingArtist = 'Unknown Artist';
  }

  const titleChanged = workingTitle !== originalTitle;
  const artistChanged = workingArtist !== originalArtist;

  return {
    title: workingTitle,
    artist: workingArtist,
    changed: titleChanged || artistChanged,
    titleChanged,
    artistChanged,
    removedParts,
  };
}
