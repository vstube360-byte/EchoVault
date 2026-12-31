import type { ServerResponse } from 'node:http';
import {
  getSpotdlStatus,
  spotdlDownload,
  spotdlFetchLyrics,
  spotdlResolve,
  spotdlSearch,
} from '../_lib/spotdlBridge.js';
import {
  HttpBodyError,
  readJsonBody,
  sendJson,
  type ReqWithOptionalBody,
} from '../_lib/http.js';

function resolveSubpath(req: ReqWithOptionalBody, parsedUrl: URL): string {
  const fromRewrite =
    parsedUrl.searchParams.get('_ev_path') ||
    parsedUrl.searchParams.get('path') ||
    '';
  if (fromRewrite) {
    return fromRewrite.replace(/^\/+|\/+$/g, '').toLowerCase();
  }

  const rawPath = parsedUrl.pathname || '';
  const match = rawPath.match(/^\/api\/spotify\/?(.*)$/i);
  if (match && match[1] && !match[1].includes('[...path]')) {
    return match[1].replace(/^\/+|\/+$/g, '').toLowerCase();
  }

  const matchedHeader = req.headers?.['x-matched-path'];
  if (typeof matchedHeader === 'string') {
    const hMatch = matchedHeader.match(/^\/api\/spotify\/?(.*)$/i);
    if (hMatch && hMatch[1] && !hMatch[1].includes('[...path]')) {
      return hMatch[1].replace(/^\/+|\/+$/g, '').toLowerCase();
    }
  }

  return '';
}

async function handleStatus(req: ReqWithOptionalBody, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  try {
    const status = await getSpotdlStatus();
    sendJson(res, status.available ? 200 : 503, status);
  } catch {
    sendJson(res, 500, { available: false, running: false, error: 'Status check failed.' });
  }
}

async function handleSearch(
  req: ReqWithOptionalBody,
  res: ServerResponse,
  parsedUrl: URL
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const q = (parsedUrl.searchParams.get('q') || '').trim();
  if (!q) {
    sendJson(res, 400, { error: 'Search query is required.', tracks: [] });
    return;
  }
  const limitRaw = Number(parsedUrl.searchParams.get('limit') || 12);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 12;

  try {
    const result = await spotdlSearch(q, limit);
    sendJson(res, result.status, result.body);
  } catch {
    sendJson(res, 502, { error: 'Spotify search failed.', tracks: [] });
  }
}

async function handleResolve(req: ReqWithOptionalBody, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'POST, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req, 64 * 1024);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) {
      sendJson(res, 400, { error: 'Spotify or YouTube Music URL is required.', tracks: [] });
      return;
    }
    const result = await spotdlResolve(query);
    sendJson(res, result.status, result.body);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 502, { error: 'Failed to resolve Spotify or YouTube Music link.', tracks: [] });
  }
}

async function handleDownload(req: ReqWithOptionalBody, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'POST, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const payload = await readJsonBody(req, 64 * 1024);
    const upstream = await spotdlDownload(payload);
    if (!upstream.ok) {
      const errBody = (await upstream.json().catch(() => ({}))) as {
        detail?: string;
        error?: string;
      };
      sendJson(res, upstream.status, {
        error: errBody.detail || errBody.error || `Download failed (HTTP ${upstream.status}).`,
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const contentDisposition = upstream.headers.get('content-disposition');
    const trackHeader = upstream.headers.get('x-echovault-track');
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
    if (trackHeader) {
      res.setHeader('X-EchoVault-Track', trackHeader);
      res.setHeader('Access-Control-Expose-Headers', 'X-EchoVault-Track, Content-Disposition');
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Failed to download track via spotDL.',
    });
  }
}

async function handleLyrics(req: ReqWithOptionalBody, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'POST, OPTIONS');
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req, 64 * 1024);
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      sendJson(res, 400, { error: 'Track title is required.' });
      return;
    }
    const artist = typeof body.artist === 'string' ? body.artist.trim() : '';
    const album = typeof body.album === 'string' ? body.album.trim() : '';
    const duration =
      typeof body.duration === 'number' && Number.isFinite(body.duration)
        ? Math.round(body.duration)
        : undefined;
    const result = await spotdlFetchLyrics(title, artist, album, duration);
    sendJson(res, 200, result);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 502, { found: false, error: 'spotDL lyrics lookup failed.' });
  }
}

export default async function handler(req: ReqWithOptionalBody, res: ServerResponse) {
  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const subpath = resolveSubpath(req, parsedUrl);

  switch (subpath) {
    case 'status':
      await handleStatus(req, res);
      return;
    case 'search':
      await handleSearch(req, res, parsedUrl);
      return;
    case 'resolve':
      await handleResolve(req, res);
      return;
    case 'download':
      await handleDownload(req, res);
      return;
    case 'lyrics':
      await handleLyrics(req, res);
      return;
    default:
      sendJson(res, 404, { error: `Unknown Spotify API route: ${subpath || '/'}` });
  }
}
