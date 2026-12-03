import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'audio/opus',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface SyncedWordPayload {
  text: string;
  startTime: number;
  endTime: number;
}

interface SyncedLinePayload {
  text: string;
  startTime: number;
  endTime: number;
  words: SyncedWordPayload[];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '24mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/sync-lyrics', async (req, res) => {
    try {
      const { audioBase64, mimeType, lyricsText, duration, title, artist } = req.body ?? {};

      if (typeof audioBase64 !== 'string' || audioBase64.length < 32) {
        return res.status(400).json({ error: 'Valid audio payload is required for AI lyric sync.' });
      }
      if (audioBase64.length > 22 * 1024 * 1024) {
        return res.status(413).json({ error: 'Audio payload is too large for AI sync.' });
      }

      const safeMime =
        typeof mimeType === 'string' && ALLOWED_AUDIO_MIMES.has(mimeType.toLowerCase())
          ? mimeType.toLowerCase()
          : 'audio/wav';

      const cleanLyrics = typeof lyricsText === 'string' ? lyricsText.trim() : '';
      const trackDuration =
        typeof duration === 'number' && Number.isFinite(duration) && duration > 0
          ? duration
          : 180;

      const ai = getGeminiClient();

      const prompt = cleanLyrics
        ? `You are a precision music lyrics forced-alignment engine.
Listen carefully to the attached audio track ("${String(title || 'Untitled').slice(0, 120)}" by "${String(artist || 'Unknown').slice(0, 120)}", total duration ${trackDuration.toFixed(2)} seconds).
Align the exact user-provided lyric lines below to the audio so every line and every individual word has accurate startTime and endTime in seconds (decimals up to 2 places).

Rules:
1. Preserve the exact wording and line breaks of the user's lyrics. Do not invent extra verses or drop lines.
2. Listen closely for when the vocalist sings each line and each word. If the audio is instrumental or a line has no vocals, distribute those lines smoothly across the musical phrasing within 0 to ${trackDuration.toFixed(2)} seconds so every word flows naturally with the beat.
3. Timestamps must be strictly chronological: 0 <= startTime < endTime <= ${trackDuration.toFixed(2)}.
4. Every line MUST include its ordered array of words with word-level startTime and endTime.

User lyrics:
${cleanLyrics.slice(0, 18000)}`
        : `Listen carefully to the attached audio track ("${String(title || 'Untitled').slice(0, 120)}" by "${String(artist || 'Unknown').slice(0, 120)}", total duration ${trackDuration.toFixed(2)} seconds).
Transcribe the sung lyrics cleanly line by line and provide accurate startTime and endTime (in seconds) for every line and every individual word.
Timestamps must be strictly chronological within 0 to ${trackDuration.toFixed(2)} seconds.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: audioBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    startTime: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                    words: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          text: { type: Type.STRING },
                          startTime: { type: Type.NUMBER },
                          endTime: { type: Type.NUMBER },
                        },
                        required: ['text', 'startTime', 'endTime'],
                      },
                    },
                  },
                  required: ['text', 'startTime', 'endTime', 'words'],
                },
              },
            },
            required: ['lines'],
          },
        },
      });

      const rawJson = (response.text ?? '').trim();
      if (!rawJson) {
        return res.status(502).json({ error: 'AI returned an empty synchronization response.' });
      }

      const parsed = JSON.parse(rawJson) as { lines?: SyncedLinePayload[] };
      if (!parsed.lines || !Array.isArray(parsed.lines) || parsed.lines.length === 0) {
        return res.status(422).json({ error: 'Could not extract synchronized lyric lines from audio.' });
      }

      // Sanitize, clamp, and ensure strictly monotonic non-overlapping word/line timings
      const sanitizedLines = parsed.lines
        .map((line, idx) => {
          const text = String(line.text || '').replace(/\s+/g, ' ').trim();
          if (!text) return null;

          const startTime = Math.max(0, Math.min(trackDuration - 0.1, Number(line.startTime) || 0));
          const endTime = Math.max(
            startTime + 0.25,
            Math.min(trackDuration, Number(line.endTime) || startTime + 2.5)
          );

          const rawWords = Array.isArray(line.words) ? line.words : [];
          let words = rawWords
            .map((w) => {
              const wt = String(w.text || '').trim();
              if (!wt) return null;
              const ws = Math.max(startTime, Math.min(endTime - 0.05, Number(w.startTime) || startTime));
              const we = Math.max(ws + 0.06, Math.min(endTime, Number(w.endTime) || ws + 0.3));
              return { text: wt, startTime: Number(ws.toFixed(2)), endTime: Number(we.toFixed(2)) };
            })
            .filter((w): w is SyncedWordPayload => Boolean(w));

          // Fallback if AI omitted words for a line: split evenly across line duration
          if (words.length === 0) {
            const tokens = text.split(/\s+/).filter(Boolean);
            const totalChars = Math.max(1, tokens.reduce((s, t) => s + t.length, 0));
            let cursor = startTime;
            const span = endTime - startTime;
            words = tokens.map((tok, wIdx) => {
              const frac = tok.length / totalChars;
              const ws = cursor;
              const we = wIdx === tokens.length - 1 ? endTime : Math.min(endTime, cursor + span * frac);
              cursor = we;
              return { text: tok, startTime: Number(ws.toFixed(2)), endTime: Number(Math.max(ws + 0.06, we).toFixed(2)) };
            });
          } else {
            words.sort((a, b) => a.startTime - b.startTime);
            for (let i = 0; i < words.length - 1; i++) {
              if (words[i].endTime > words[i + 1].startTime) {
                words[i].endTime = Number(Math.max(words[i].startTime + 0.05, words[i + 1].startTime).toFixed(2));
              }
            }
          }

          return {
            id: `ai_${idx}`,
            text,
            startTime: Number(startTime.toFixed(2)),
            endTime: Number(endTime.toFixed(2)),
            words,
          };
        })
        .filter((l): l is NonNullable<typeof l> => Boolean(l));

      sanitizedLines.sort((a, b) => a.startTime - b.startTime);

      return res.json({ lines: sanitizedLines });
    } catch (err) {
      console.error('AI sync-lyrics error:', err);
      const message = err instanceof Error ? err.message : 'Failed to synchronize lyrics with AI.';
      return res.status(500).json({ error: message });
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
