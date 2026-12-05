import type { ServerResponse } from 'node:http';
import {
  readJsonBody,
  romanizeLyricsPayload,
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
    const body = await readJsonBody(req);
    const rawLines = Array.isArray(body?.lines) ? body.lines : [];
    const out = await romanizeLyricsPayload(rawLines);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(out));
  } catch (err) {
    console.error('Vercel lyrics/romanize error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Failed to romanize lyrics.' }));
  }
}
