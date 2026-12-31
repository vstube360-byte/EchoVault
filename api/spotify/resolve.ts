import type { ServerResponse } from 'node:http';
import { spotdlResolve } from '../_lib/spotdlBridge.js';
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
