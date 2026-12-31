import type { ServerResponse } from 'node:http';
import { getSpotdlStatus } from '../_lib/spotdlBridge.js';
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
  try {
    const status = await getSpotdlStatus();
    sendJson(res, status.available ? 200 : 503, status);
  } catch {
    sendJson(res, 500, { available: false, running: false, error: 'Status check failed.' });
  }
}
