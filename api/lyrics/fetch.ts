import type { ServerResponse } from 'node:http';
import {
  fetchOnlineLyricsPayload,
  readJsonBody,
  type ReqWithOptionalBody,
} from '../../src/server/lyricsEngine';

export default async function handler(req: ReqWithOptionalBody, res: ServerResponse) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  try {
    const payload = await readJsonBody(req);
    const result = await fetchOnlineLyricsPayload(payload);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body));
  } catch (err) {
    console.error('Vercel lyrics/fetch error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Failed to fetch lyrics from online source.' }));
  }
}
