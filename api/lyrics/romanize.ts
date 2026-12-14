import type { ServerResponse } from 'node:http';
import {
  HttpBodyError,
  readJsonBody,
  sendJson,
  type ReqWithOptionalBody,
} from '../_lib/http.js';
import { romanizeLyricsPayload } from '../_lib/romanizeEngine.js';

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
    const body = await readJsonBody(req, 256 * 1024);
    const rawLines = Array.isArray(body?.lines) ? body.lines : [];
    const out = await romanizeLyricsPayload(rawLines);
    sendJson(res, 200, out);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    console.error('Vercel lyrics/romanize error:', err);
    sendJson(res, 500, { error: 'Failed to romanize lyrics.' });
  }
}
