import type { ServerResponse } from 'node:http';
import { spotdlDownload } from '../_lib/spotdlBridge.js';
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
    const payload = await readJsonBody(req, 64 * 1024);
    const upstream = await spotdlDownload(payload);
    if (!upstream.ok) {
      const errBody = (await upstream.json().catch(() => ({}))) as {
        detail?: string;
        error?: string;
      };
      sendJson(res, upstream.status, {
        error: errBody.detail || errBody.error || `Download failed (HTTP ${upstream.status}).`,
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const contentDisposition = upstream.headers.get('content-disposition');
    const trackHeader = upstream.headers.get('x-echovault-track');
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
    if (trackHeader) {
      res.setHeader('X-EchoVault-Track', trackHeader);
      res.setHeader('Access-Control-Expose-Headers', 'X-EchoVault-Track, Content-Disposition');
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
  } catch (err) {
    if (err instanceof HttpBodyError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Failed to download track via spotDL.',
    });
  }
}
