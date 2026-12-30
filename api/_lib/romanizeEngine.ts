import fs from 'node:fs';
import path from 'node:path';
import { pinyin } from 'pinyin-pro';

const NON_LATIN_REGEX =
  /[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u0DFF\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
const JAPANESE_KANA_REGEX = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/;
const CJK_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF]/;

let kuroshiroInitPromise: Promise<{
  convert: (text: string, opts: Record<string, string>) => Promise<string>;
} | null> | null = null;

function resolveKuromojiDictPath(): string | undefined {
  const candidates = [
    path.join(process.cwd(), 'node_modules/kuroshiro-analyzer-kuromoji/dict'),
    path.join(process.cwd(), 'node_modules/kuromoji/dict'),
  ];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) return dir;
    } catch {
      // Continue
    }
  }
  return undefined;
}

async function getKuroshiro() {
  if (!kuroshiroInitPromise) {
    kuroshiroInitPromise = (async () => {
      try {
        const [{ default: Kuroshiro }, { default: KuromojiAnalyzer }] = await Promise.all([
          import('kuroshiro'),
          import('kuroshiro-analyzer-kuromoji'),
        ]);
        const KuroCtor =
          (Kuroshiro as unknown as { default?: new () => unknown }).default || Kuroshiro;
        const AnalyzerCtor =
          (KuromojiAnalyzer as unknown as { default?: new (opts?: { dictPath?: string }) => unknown })
            .default || KuromojiAnalyzer;
        const instance = new (KuroCtor as new () => {
          init: (analyzer: unknown) => Promise<void>;
          convert: (text: string, opts: Record<string, string>) => Promise<string>;
        })();
        const dictPath = resolveKuromojiDictPath();
        const analyzer = dictPath
          ? new (AnalyzerCtor as new (opts?: { dictPath?: string }) => unknown)({ dictPath })
          : new (AnalyzerCtor as new () => unknown)();
        await instance.init(analyzer);
        return instance;
      } catch (err) {
        console.warn('Kuroshiro init skipped (falling back to lightweight romanizer):', err);
        return null;
      }
    })();
  }
  return kuroshiroInitPromise;
}

function fallbackPinyin(line: string): string | null {
  if (!CJK_REGEX.test(line)) return null;
  const converted = line.replace(/[\u3400-\u4DBF\u4E00-\u9FFF]+/g, (seg) => {
    const py = pinyin(seg, { toneType: 'none', type: 'array' }).join(' ');
    return ` ${py} `;
  });
  const normalized = converted
    .replace(/\s+([,.!?;:)"\]])/g, '$1')
    .replace(/([(\["])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized && normalized !== line.trim() ? normalized : null;
}

export async function romanizeLyricsPayload(
  rawLines: unknown[]
): Promise<{ romanized: Array<string | null> }> {
  const lines: string[] = rawLines
    .slice(0, 600)
    .map((item) => (typeof item === 'string' ? item.slice(0, 500) : ''));

  if (lines.length === 0) {
    return { romanized: [] };
  }

  const fullText = lines.join('\n');
  const isJapanese = JAPANESE_KANA_REGEX.test(fullText);
  const kuroshiro = isJapanese ? await getKuroshiro() : null;

  const romanized = await Promise.all(
    lines.map(async (line) => {
      if (!line.trim() || !NON_LATIN_REGEX.test(line)) return null;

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
          if (cleaned && NON_LATIN_REGEX.test(cleaned)) {
            return isJapanese ? cleaned : fallbackPinyin(cleaned) || cleaned;
          }
          return cleaned || null;
        } catch {
          // Fall back cleanly
        }
      }

      if (!isJapanese) {
        return fallbackPinyin(line);
      }

      return null;
    })
  );

  return { romanized };
}
