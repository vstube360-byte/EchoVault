import type { ServerResponse } from 'node:http';
import {
  HttpBodyError,
  readJsonBody,
  sendJson,
  type ReqWithOptionalBody,
} from '../_lib/http.js';
import { fetchLyricsCandidatesPayload } from '../_lib/lyricsLookup.js';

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
    const payload = await readJsonBody(req, 64 * 1024);
    const result = await fetchLyricsCandidatesPayload(payload);
    sendJson(res, result.status, result.body);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    console.error('Vercel lyrics/candidates error:', err);
    sendJson(res, 500, { error: 'Failed to search lyric versions.' });
  }
}
