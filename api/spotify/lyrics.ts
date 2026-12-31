import type { ServerResponse } from 'node:http';
import { spotdlFetchLyrics } from '../_lib/spotdlBridge.js';
import {
  HttpBodyError,
  readJsonBody,
  sendJson,
  type ReqWithOptionalBody,
} from '../_lib/http.js';

export default async function handler(req: ReqWithOptionalBody, res: ServerResponse) {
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
