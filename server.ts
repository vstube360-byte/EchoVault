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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '24mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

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
