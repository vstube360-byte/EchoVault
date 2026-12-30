import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGeminiAlignmentStatus } from '../../_lib/geminiAlign.js';
import { sendJson } from '../../_lib/http.js';

export default function handler(req: IncomingMessage, res: ServerResponse) {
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

  sendJson(res, 200, getGeminiAlignmentStatus());
}
