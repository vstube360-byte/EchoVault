import type { ServerResponse } from 'node:http';
import { searchYouTubeMusicCatalog } from '../_lib/ytMusicSearch.js';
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
    const payload = await readJsonBody(req, 16 * 1024);
    const result = await searchYouTubeMusicCatalog(payload);
    sendJson(res, result.status, result.body);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: 'Failed to search YouTube Music.' });
  }
}
