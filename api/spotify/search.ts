import type { ServerResponse } from 'node:http';
import { spotdlSearch } from '../_lib/spotdlBridge.js';
import { sendJson, type ReqWithOptionalBody } from '../_lib/http.js';

export default async function handler(req: ReqWithOptionalBody, res: ServerResponse) {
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

  const parsedUrl = new URL(req.url || '/', 'http://localhost');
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
