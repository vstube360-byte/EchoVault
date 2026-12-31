import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  fetchLyricsCandidatesPayload,
  fetchOnlineLyricsPayload,
} from './api/_lib/lyricsLookup.js';
import { romanizeLyricsPayload } from './api/_lib/romanizeEngine.js';
import {
  getGeminiStatus,
  runGeminiPickLyrics,
  runGeminiRenameBatch,
} from './api/_lib/geminiTasks.js';
import { fetchMediaArtPayload } from './api/_lib/mediaArt.js';
import { searchYouTubeMusicCatalog } from './api/_lib/ytMusicSearch.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  const RATE_WINDOW_MS = 60_000;
  const RATE_MAX_REQUESTS = 90;
  const rateBuckets = new Map<string, number[]>();

  const lyricsRateLimit: express.RequestHandler = (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - RATE_WINDOW_MS;
    const prev = rateBuckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);
    if (recent.length >= RATE_MAX_REQUESTS) {
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: 'Too many lyrics requests. Please wait a moment and try again.',
        rateLimited: true,
        retryAfterSec,
      });
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    if (rateBuckets.size > 1000) {
      for (const [ip, hits] of rateBuckets.entries()) {
        if (!hits.some((ts) => ts > cutoff)) rateBuckets.delete(ip);
      }
    }
    next();
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/lyrics', lyricsRateLimit);

  app.post('/api/lyrics/romanize', async (req, res) => {
    try {
      const rawLines = Array.isArray(req.body?.lines) ? req.body.lines : [];
      const out = await romanizeLyricsPayload(rawLines);
      return res.json(out);
    } catch (err) {
      console.error('Romanize error:', err);
      return res.status(500).json({ error: 'Failed to romanize lyrics.' });
    }
  });

  app.post('/api/lyrics/fetch', async (req, res) => {
    try {
      const result = await fetchOnlineLyricsPayload(req.body ?? {});
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('Online lyrics fetch error:', err);
      return res.status(500).json({ error: 'Failed to fetch lyrics from online source.' });
    }
  });

  app.post('/api/lyrics/candidates', async (req, res) => {
    try {
      const result = await fetchLyricsCandidatesPayload(req.body ?? {});
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('Lyrics candidates error:', err);
      return res.status(500).json({ error: 'Failed to search lyric versions.' });
    }
  });

  app.use('/api/gemini', lyricsRateLimit);

  app.get('/api/gemini/status', (_req, res) => {
    return res.json(getGeminiStatus());
  });

  app.post('/api/gemini/rename', async (req, res) => {
    try {
      const result = await runGeminiRenameBatch((req.body ?? {}) as Record<string, unknown>);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('Gemini rename error:', err);
      return res.status(500).json({ error: 'Gemini rename failed.' });
    }
  });

  app.post('/api/gemini/pick-lyrics', async (req, res) => {
    try {
      const result = await runGeminiPickLyrics((req.body ?? {}) as Record<string, unknown>);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('Gemini pick-lyrics error:', err);
      return res.status(500).json({ error: 'Gemini lyric selection failed.' });
    }
  });

  app.use('/api/media', lyricsRateLimit);

  app.post('/api/media/art', async (req, res) => {
    try {
      const result = await fetchMediaArtPayload((req.body ?? {}) as Record<string, unknown>);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('Media art fetch error:', err);
      return res.status(500).json({ error: 'Failed to fetch song artwork and GIFs.' });
    }
  });

  app.use('/api/music', lyricsRateLimit);

  app.post('/api/music/search', async (req, res) => {
    try {
      const result = await searchYouTubeMusicCatalog((req.body ?? {}) as Record<string, unknown>);
      return res.status(result.status).json(result.body);
    } catch (err) {
      console.error('YouTube Music search error:', err);
      return res.status(500).json({ error: 'Failed to search YouTube Music.' });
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
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`EchoVault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EchoVault server:', err);
  process.exit(1);
});
