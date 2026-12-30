import { pinyin } from 'pinyin-pro';
import type { LyricLine, LyricRecord, LyricWord } from '../types/music';

const NON_LATIN_REGEX =
  /[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u0DFF\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;

const JAPANESE_KANA_REGEX = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/;
const CJK_KANJI_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF]/;

export function hasNonLatinScript(text: string): boolean {
  return NON_LATIN_REGEX.test(text);
}

export function hasJapaneseKana(text: string): boolean {
  return JAPANESE_KANA_REGEX.test(text);
}

export function needsServerRomanization(
  lines: Array<{
    text: string;
    romanized?: string;
    backgroundText?: string;
    backgroundRomanized?: string;
  }>
): boolean {
  const fullText = lines
    .map((l) => (l.backgroundText ? `${l.text}\n${l.backgroundText}` : l.text))
    .join('\n');
  const isJapanese = hasJapaneseKana(fullText);
  return lines.some((l) => {
    if (hasNonLatinScript(l.text)) {
      if (!l.romanized) return true;
      if (isJapanese && CJK_KANJI_REGEX.test(l.romanized)) return true;
    }
    if (l.backgroundText && hasNonLatinScript(l.backgroundText)) {
      if (!l.backgroundRomanized) return true;
      if (isJapanese && CJK_KANJI_REGEX.test(l.backgroundRomanized)) return true;
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// 1. Korean Hangul (Revised Romanization with basic liaison)
// ---------------------------------------------------------------------------
const HANGUL_INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp',
  's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];
const HANGUL_MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o',
  'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];
const HANGUL_FINALS = [
  '', 'k', 'k', 'ks', 'n', 'nj', 'nh', 't', 'l', 'lk', 'lm', 'lb', 'ls',
  'lt', 'lp', 'lh', 'm', 'p', 'ps', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't',
];
const HANGUL_FINALS_LIAISON_BEFORE_VOWEL = [
  '', 'g', 'kk', 'gs', 'n', 'nj', 'nh', 'd', 'r', 'lg', 'lm', 'lb', 'ls',
  'lt', 'lp', 'lh', 'm', 'b', 'bs', 's', 'ss', 'ng', 'j', 'ch', 'k', 't', 'p', '',
];

function romanizeHangulWord(word: string): string {
  const chars = Array.from(word);
  let out = '';

  for (let i = 0; i < chars.length; i++) {
    const code = chars[i].charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) {
      out += chars[i];
      continue;
    }

    const offset = code - 0xac00;
    const lIdx = Math.floor(offset / 588);
    const vIdx = Math.floor((offset % 588) / 28);
    const tIdx = offset % 28;

    const nextCode = i + 1 < chars.length ? chars[i + 1].charCodeAt(0) : 0;
    const nextIsHangulVowelStart =
      nextCode >= 0xac00 && nextCode <= 0xd7a3 && Math.floor((nextCode - 0xac00) / 588) === 11;

    let initial = HANGUL_INITIALS[lIdx];
    // Word-initial ㄹ sounds closer to r, medial ㄹ already r; keep clean RR
    if (i > 0 && lIdx === 5) {
      // Previous syllable ended in ㅇ (21) or ㄴ (4): ㄴ+ㄹ -> ll, ㅇ+ㄹ -> ngn sometimes, keep clean
      const prevCode = chars[i - 1].charCodeAt(0);
      if (prevCode >= 0xac00 && prevCode <= 0xd7a3) {
        const prevT = (prevCode - 0xac00) % 28;
        if (prevT === 8) initial = 'l';
      }
    }

    const medial = HANGUL_MEDIALS[vIdx];
    const finalStr =
      nextIsHangulVowelStart && tIdx > 0
        ? HANGUL_FINALS_LIAISON_BEFORE_VOWEL[tIdx]
        : HANGUL_FINALS[tIdx];

    out += initial + medial + finalStr;
  }

  return out;
}

// ---------------------------------------------------------------------------
// 2. Japanese Hiragana & Katakana (Hepburn Romaji)
// ---------------------------------------------------------------------------
const KANA_DIGRAPHS: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  てぃ: 'ti', てゅ: 'tyu', でぃ: 'di', でゅ: 'dyu',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ヴぁ: 'va', ヴぃ: 'vi', ヴぇ: 've', ヴぉ: 'vo',
  ちぇ: 'che', しぇ: 'she', じぇ: 'je', とぅ: 'tu', どぅ: 'du',
};

const KANA_MONOGRAPHS: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'o',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ヴ: 'vu',
};

function katakanaToHiragana(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= 0x30a1 && code <= 0x30f6) {
    return String.fromCharCode(code - 0x60);
  }
  return ch;
}

function romanizeKanaSegment(segment: string): string {
  const hira = Array.from(segment).map(katakanaToHiragana);
  let out = '';
  let geminateNext = false;

  for (let i = 0; i < hira.length; i++) {
    const cur = hira[i];
    if (cur === 'っ') {
      geminateNext = true;
      continue;
    }

    if (cur === 'ー') {
      const lastVowelMatch = out.match(/[aeiou]$/);
      if (lastVowelMatch) {
        out += lastVowelMatch[0];
      }
      geminateNext = false;
      continue;
    }

    if (cur === 'ん') {
      // Check next sound for 'm' before b/p/m or apostrophe before vowel/y
      const next = hira[i + 1] || '';
      const nextRom =
        (i + 2 < hira.length && KANA_DIGRAPHS[next + hira[i + 2]]) ||
        KANA_MONOGRAPHS[next] ||
        '';
      if (/^[bpm]/.test(nextRom)) {
        out += 'm';
      } else if (/^[aeiouy]/.test(nextRom)) {
        out += "n'";
      } else {
        out += 'n';
      }
      geminateNext = false;
      continue;
    }

    let rom = '';
    if (i + 1 < hira.length && KANA_DIGRAPHS[cur + hira[i + 1]]) {
      rom = KANA_DIGRAPHS[cur + hira[i + 1]];
      i += 1;
    } else if (KANA_MONOGRAPHS[cur]) {
      rom = KANA_MONOGRAPHS[cur];
    } else {
      out += segment[i] || cur;
      geminateNext = false;
      continue;
    }

    if (geminateNext && rom.length > 0 && !/^[aeiou]/.test(rom)) {
      out += rom.startsWith('ch') ? 't' + rom : rom[0] + rom;
    } else {
      out += rom;
    }
    geminateNext = false;
  }

  return out;
}

// ---------------------------------------------------------------------------
// 3. Indic Abugida (Devanagari, Bengali, Gurmukhi, Gujarati, Tamil, Telugu, Kannada, Malayalam)
// ---------------------------------------------------------------------------
const INDIC_BLOCKS = [
  0x0900, // Devanagari (Hindi, Marathi, Sanskrit)
  0x0980, // Bengali / Assamese
  0x0a00, // Gurmukhi (Punjabi)
  0x0a80, // Gujarati
  0x0b80, // Tamil
  0x0c00, // Telugu
  0x0c80, // Kannada
  0x0d00, // Malayalam
];

const INDIC_VOWELS: Record<number, string> = {
  0x05: 'a', 0x06: 'aa', 0x07: 'i', 0x08: 'ee', 0x09: 'u', 0x0a: 'oo',
  0x0b: 'ri', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x12: 'o', 0x13: 'o', 0x14: 'au',
};

const INDIC_MATRAS: Record<number, string> = {
  0x3e: 'aa', 0x3f: 'i', 0x40: 'ee', 0x41: 'u', 0x42: 'oo',
  0x43: 'ri', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au',
};

const INDIC_CONSONANTS: Record<number, string> = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ng',
  0x1a: 'ch', 0x1b: 'chh', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'ny',
  0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n',
  0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n', 0x29: 'n',
  0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm',
  0x2f: 'y', 0x30: 'r', 0x31: 'r', 0x32: 'l', 0x33: 'l', 0x34: 'zh',
  0x35: 'v', 0x36: 'sh', 0x37: 'sh', 0x38: 's', 0x39: 'h',
  0x58: 'q', 0x59: 'kh', 0x5a: 'gh', 0x5b: 'z', 0x5c: 'r', 0x5d: 'rh', 0x5e: 'f', 0x5f: 'y',
};

const INDIC_NUKTA_OVERRIDES: Record<number, string> = {
  0x15: 'q', 0x16: 'kh', 0x17: 'gh', 0x1c: 'z', 0x21: 'r', 0x22: 'rh', 0x2b: 'f',
};

function getIndicBlockBase(code: number): number | null {
  for (const base of INDIC_BLOCKS) {
    if (code >= base && code <= base + 0x7f) return base;
  }
  return null;
}

function romanizeIndicWord(word: string): string {
  const chars = Array.from(word);
  let out = '';
  let consonantCount = 0;

  for (let i = 0; i < chars.length; i++) {
    const code = chars[i].charCodeAt(0);
    const base = getIndicBlockBase(code);
    if (base === null) {
      out += chars[i];
      continue;
    }

    const off = code - base;
    if (INDIC_VOWELS[off]) {
      out += INDIC_VOWELS[off];
      continue;
    }

    if (INDIC_CONSONANTS[off]) {
      consonantCount++;
      let cons = INDIC_CONSONANTS[off];

      // Check nukta (0x3C)
      if (i + 1 < chars.length && chars[i + 1].charCodeAt(0) === base + 0x3c) {
        if (INDIC_NUKTA_OVERRIDES[off]) cons = INDIC_NUKTA_OVERRIDES[off];
        i += 1;
      }

      const nextCode = i + 1 < chars.length ? chars[i + 1].charCodeAt(0) : 0;
      const nextOff = nextCode >= base && nextCode <= base + 0x7f ? nextCode - base : -1;

      if (nextOff === 0x4d) {
        // Virama / halant suppresses inherent 'a'
        out += cons;
        i += 1;
      } else if (nextOff >= 0 && INDIC_MATRAS[nextOff]) {
        out += cons + INDIC_MATRAS[nextOff];
        i += 1;
      } else {
        // Inherent 'a', applying Hindi-style word-final schwa deletion when word has >1 consonant
        const isLastIndicChar =
          i + 1 >= chars.length || getIndicBlockBase(chars[i + 1].charCodeAt(0)) === null;
        if (isLastIndicChar && consonantCount > 1 && base === 0x0900) {
          out += cons;
        } else {
          out += cons + 'a';
        }
      }
      continue;
    }

    if (off === 0x01 || off === 0x02) {
      // Chandrabindu / Anusvara
      out += 'n';
    } else if (off === 0x03) {
      // Visarga
      out += 'h';
    } else if (off === 0x3d) {
      out += "'";
    } else if (off === 0x64 || off === 0x65) {
      // Danda punctuation
      out += '.';
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 4. Cyrillic, Greek, Arabic/Urdu/Persian, Hebrew, Thai
// ---------------------------------------------------------------------------
const SIMPLE_CHAR_MAP: Record<string, string> = {
  // Cyrillic
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'Yo', Ж: 'Zh', З: 'Z',
  И: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R',
  С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'Kh', Ц: 'Ts', Ч: 'Ch', Ш: 'Sh', Щ: 'Shch',
  Ъ: '', Ы: 'Y', Ь: '', Э: 'E', Ю: 'Yu', Я: 'Ya',
  і: 'i', ї: 'yi', є: 'ye', ґ: 'g', І: 'I', Ї: 'Yi', Є: 'Ye', Ґ: 'G',

  // Greek
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i',
  κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's',
  ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  ά: 'a', έ: 'e', ή: 'i', ί: 'i', ό: 'o', ύ: 'y', ώ: 'o',
  Α: 'A', Β: 'V', Γ: 'G', Δ: 'D', Ε: 'E', Ζ: 'Z', Η: 'I', Θ: 'Th', Ι: 'I',
  Κ: 'K', Λ: 'L', Μ: 'M', Ν: 'N', Ξ: 'X', Ο: 'O', Π: 'P', Ρ: 'R', Σ: 'S',
  Τ: 'T', Υ: 'Y', Φ: 'F', Χ: 'Ch', Ψ: 'Ps', Ω: 'O',

  // Arabic / Persian / Urdu
  ا: 'a', أ: 'a', إ: 'i', آ: 'aa', ب: 'b', پ: 'p', ت: 't', ث: 'th',
  ج: 'j', چ: 'ch', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z',
  ژ: 'zh', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: "'",
  غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ک: 'k', گ: 'g', ل: 'l', م: 'm',
  ن: 'n', ں: 'n', ه: 'h', ہ: 'h', ة: 'a', و: 'w', ي: 'y', ی: 'y', ے: 'e',
  ى: 'a', ئ: 'y', ء: "'",
  '\u064e': 'a', '\u064f': 'u', '\u0650': 'i', '\u064b': 'an', '\u064c': 'un', '\u064d': 'in',
  '\u0651': '', '\u0652': '',

  // Hebrew
  א: '', ב: 'b', ג: 'g', ד: 'd', ה: 'h', ו: 'v', ז: 'z', ח: 'ch',
  ט: 't', י: 'y', כ: 'k', ך: 'kh', ל: 'l', מ: 'm', ם: 'm', נ: 'n',
  ן: 'n', ס: 's', ע: '', פ: 'p', ף: 'f', צ: 'ts', ץ: 'ts', ק: 'q',
  ר: 'r', ש: 'sh', ת: 't',

  // Thai consonants / vowels (approximate phonetic)
  ก: 'k', ข: 'kh', ค: 'kh', ฆ: 'kh', ง: 'ng', จ: 'ch', ฉ: 'ch', ช: 'ch',
  ซ: 's', ฌ: 'ch', ญ: 'y', ด: 'd', ต: 't', ถ: 'th', ท: 'th', ธ: 'th',
  น: 'n', บ: 'b', ป: 'p', ผ: 'ph', ฝ: 'f', พ: 'ph', ฟ: 'f', ภ: 'ph',
  ม: 'm', ย: 'y', ร: 'r', ล: 'l', ว: 'w', ศ: 's', ษ: 's', ส: 's',
  ห: 'h', อ: 'o', ฮ: 'h',
  ะ: 'a', า: 'aa', 'ั': 'a', 'ิ': 'i', 'ี': 'ii', 'ึ': 'ue', 'ื': 'ue',
  'ุ': 'u', 'ู': 'uu', เ: 'e', แ: 'ae', โ: 'o', ไ: 'ai', ใ: 'ai',
  'ๆ': '', '่': '', '้': '', '๊': '', '๋': '', '์': '',

  // Japanese / Chinese common punctuation normalization
  '。': '.', '、': ',', '，': ',', '！': '!', '？': '?', '「': '"', '」': '"',
  '（': '(', '）': ')', '～': '~', '・': ' ', '　': ' ',
};

function reorderThaiLeadingVowels(text: string): string {
  // Thai leading vowels (U+0E40..U+0E44) precede the consonant in Unicode
  return text.replace(/([\u0E40-\u0E44])([\u0E01-\u0E2E])/g, '$2$1');
}

const SCRIPT_SEGMENT_REGEX =
  /([\uAC00-\uD7AF]+)|([\u3040-\u309F\u30A0-\u30FFー]+)|([\u3400-\u4DBF\u4E00-\u9FFF]+)|([\u0900-\u0DFF]+)|([\u0370-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0E00-\u0E7F\u3000-\u303F\uFF01-\uFF5E]+)/g;

/**
 * Offline multi-script romanizer supporting Hangul, Hiragana/Katakana,
 * Mandarin Pinyin, Indic Abugidas, Cyrillic, Greek, Arabic/Urdu, Hebrew & Thai.
 * Returns undefined for pure Latin/punctuation lines so English lines stay clean.
 */
export function romanizeText(
  text: string,
  options?: { isJapanese?: boolean }
): string | undefined {
  if (!text || !hasNonLatinScript(text)) {
    return undefined;
  }

  const isJapanese = options?.isJapanese ?? hasJapaneseKana(text);

  const replaced = text.replace(
    SCRIPT_SEGMENT_REGEX,
    (
      match: string,
      hangulSeg?: string,
      kanaSeg?: string,
      hanziSeg?: string,
      indicSeg?: string,
      charMapSeg?: string
    ) => {
      if (hangulSeg) {
        return romanizeHangulWord(hangulSeg);
      }
      if (kanaSeg) {
        return romanizeKanaSegment(kanaSeg);
      }
      if (hanziSeg) {
        // Avoid forcing Mandarin Pinyin on Japanese Kanji when Kana is present;
        // Kanji in Japanese songs should be handled by server Kuroshiro or kept distinct.
        if (isJapanese) {
          return hanziSeg;
        }
        const py = pinyin(hanziSeg, { toneType: 'none', type: 'array' }).join(' ');
        return ` ${py} `;
      }
      if (indicSeg) {
        return romanizeIndicWord(indicSeg);
      }
      if (charMapSeg) {
        const prepared = /[\u0E00-\u0E7F]/.test(charMapSeg)
          ? reorderThaiLeadingVowels(charMapSeg)
          : charMapSeg;
        let out = '';
        for (const ch of Array.from(prepared)) {
          out += SIMPLE_CHAR_MAP[ch] ?? ch;
        }
        return out;
      }
      return match;
    }
  );

  const normalized = replaced
    .replace(/\s+([,.!?;:)"\]])/g, '$1')
    .replace(/([(\["])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized || normalized === text.trim()) {
    return undefined;
  }
  return normalized;
}

/**
 * Applies instant offline romanization across every non-Latin line & background vocal in a LyricRecord.
 */
export function applyOfflineRomanization(lyric: LyricRecord): LyricRecord {
  const fullText = lyric.lines
    .map((l) => (l.backgroundText ? `${l.text}\n${l.backgroundText}` : l.text))
    .join('\n');
  if (!hasNonLatinScript(fullText)) {
    return lyric;
  }

  const isJapanese = hasJapaneseKana(fullText);
  let changed = false;
  const nextLines: LyricLine[] = lyric.lines.map((line) => {
    let nextLine = line;
    if (!line.romanized) {
      const rom = romanizeText(line.text, { isJapanese });
      if (rom) {
        changed = true;
        nextLine = { ...nextLine, romanized: rom };
      }
    }
    if (line.backgroundText && !line.backgroundRomanized) {
      const bgRom = romanizeText(line.backgroundText, { isJapanese });
      if (bgRom) {
        changed = true;
        nextLine = { ...nextLine, backgroundRomanized: bgRom };
      }
    }
    return nextLine;
  });

  if (!changed) return lyric;
  return {
    ...lyric,
    lines: nextLines,
  };
}

/**
 * Enriches a LyricRecord with server-side morphological romanization (especially Japanese Kanji
 * via Kuroshiro), falling back cleanly to offline romanization if offline or unreachable.
 */
export async function enrichLyricRomanization(lyric: LyricRecord): Promise<LyricRecord> {
  const offlineEnriched = applyOfflineRomanization(lyric);
  const fullText = offlineEnriched.lines
    .map((l) => (l.backgroundText ? `${l.text}\n${l.backgroundText}` : l.text))
    .join('\n');

  if (!hasNonLatinScript(fullText) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return offlineEnriched;
  }

  const needsServer = needsServerRomanization(offlineEnriched.lines);
  if (!needsServer) {
    return offlineEnriched;
  }

  // Batch both main lines and any background vocal texts into one request
  const payloadTexts: string[] = [];
  const mainSlotIndex: number[] = [];
  const bgSlotIndex: Array<number | null> = [];

  for (const line of offlineEnriched.lines) {
    mainSlotIndex.push(payloadTexts.length);
    payloadTexts.push(line.text);
    if (line.backgroundText && hasNonLatinScript(line.backgroundText)) {
      bgSlotIndex.push(payloadTexts.length);
      payloadTexts.push(line.backgroundText);
    } else {
      bgSlotIndex.push(null);
    }
  }

  try {
    const res = await fetch('/api/lyrics/romanize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: payloadTexts,
      }),
    });
    if (!res.ok) return offlineEnriched;
    const data = (await res.json()) as { romanized?: Array<string | null> };
    if (!Array.isArray(data.romanized)) return offlineEnriched;

    let changed = false;
    const mergedLines = offlineEnriched.lines.map((line, idx) => {
      let nextLine = line;
      const serverMain = data.romanized?.[mainSlotIndex[idx]];
      if (typeof serverMain === 'string' && serverMain.trim() && serverMain !== line.romanized) {
        changed = true;
        nextLine = { ...nextLine, romanized: serverMain.trim() };
      }
      const bgIdx = bgSlotIndex[idx];
      if (bgIdx !== null) {
        const serverBg = data.romanized?.[bgIdx];
        if (
          typeof serverBg === 'string' &&
          serverBg.trim() &&
          serverBg !== line.backgroundRomanized
        ) {
          changed = true;
          nextLine = { ...nextLine, backgroundRomanized: serverBg.trim() };
        }
      }
      return nextLine;
    });

    if (!changed) return offlineEnriched;
    return {
      ...offlineEnriched,
      lines: mergedLines,
      updatedAt: Date.now(),
    };
  } catch {
    return offlineEnriched;
  }
}

/**
 * Aligns every word of a romanized string to exact real-time start/end timestamps
 * derived from its corresponding main or background word/syllable array.
 */
export function alignRomanizedWords(
  romanizedText: string,
  sourceWords: LyricWord[] | undefined,
  fallbackStart: number,
  fallbackEnd: number,
  isBackground = false
): LyricWord[] {
  const clean = romanizedText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const tokens = clean.split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const safeStart = Math.max(0, fallbackStart);
  const safeEnd = Math.max(safeStart + Math.max(0.2, tokens.length * 0.08), fallbackEnd);

  if (!sourceWords || sourceWords.length === 0) {
    const totalWeight = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0) || 1;
    const totalDur = safeEnd - safeStart;
    let cursor = safeStart;
    return tokens.map((tok, i) => {
      const share = (Math.max(1, tok.length) / totalWeight) * totalDur;
      const wStart = cursor;
      const wEnd = i === tokens.length - 1 ? safeEnd : Math.max(wStart + 0.05, cursor + share);
      cursor = wEnd;
      return {
        text: tok,
        startTime: wStart,
        endTime: wEnd,
        ...(isBackground ? { isBackground: true } : {}),
      };
    });
  }

  // Exact 1:1 token match -> directly inherit precise source timestamps
  if (tokens.length === sourceWords.length) {
    return tokens.map((tok, i) => ({
      text: tok,
      startTime: sourceWords[i].startTime,
      endTime: Math.max(sourceWords[i].startTime + 0.05, sourceWords[i].endTime),
      ...(isBackground ? { isBackground: true } : {}),
    }));
  }

  // Piecewise time interpolation weighted by romanized word length against source word timeline
  const srcCount = sourceWords.length;
  const srcWeights = sourceWords.map((w) => Math.max(1, w.text.replace(/\s+/g, '').length));
  const totalSrcWeight = srcWeights.reduce((acc, w) => acc + w, 0) || srcCount;

  const srcSegments: Array<{ u0: number; u1: number; t0: number; t1: number }> = [];
  let srcAcc = 0;
  for (let i = 0; i < srcCount; i++) {
    const u0 = srcAcc / totalSrcWeight;
    srcAcc += srcWeights[i];
    const u1 = i === srcCount - 1 ? 1 : srcAcc / totalSrcWeight;
    srcSegments.push({
      u0,
      u1,
      t0: sourceWords[i].startTime,
      t1: Math.max(sourceWords[i].startTime + 0.05, sourceWords[i].endTime),
    });
  }

  const sampleTimeAtProgress = (u: number): number => {
    const clamped = Math.max(0, Math.min(1, u));
    for (let i = 0; i < srcSegments.length; i++) {
      const seg = srcSegments[i];
      if (clamped <= seg.u1 || i === srcSegments.length - 1) {
        const span = Math.max(1e-6, seg.u1 - seg.u0);
        const local = Math.max(0, Math.min(1, (clamped - seg.u0) / span));
        return seg.t0 + (seg.t1 - seg.t0) * local;
      }
    }
    return srcSegments[srcSegments.length - 1].t1;
  };

  const romWeights = tokens.map((t) => Math.max(1, t.replace(/[^A-Za-z0-9]/g, '').length || t.length));
  const totalRomWeight = romWeights.reduce((acc, w) => acc + w, 0) || tokens.length;

  let romAcc = 0;
  let prevEnd = srcSegments[0].t0;
  return tokens.map((tok, i) => {
    const u0 = romAcc / totalRomWeight;
    romAcc += romWeights[i];
    const u1 = i === tokens.length - 1 ? 1 : romAcc / totalRomWeight;

    const rawStart = sampleTimeAtProgress(u0);
    const rawEnd = sampleTimeAtProgress(u1);
    const startTime = Math.max(prevEnd, rawStart);
    const endTime = Math.max(startTime + 0.06, rawEnd);
    prevEnd = endTime;

    return {
      text: tok,
      startTime,
      endTime,
      ...(isBackground ? { isBackground: true } : {}),
    };
  });
}
