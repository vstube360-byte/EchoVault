import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export interface SpotdlTrackItem {
  id: string;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  year: number | null;
  duration: number;
  coverUrl: string | null;
  url: string | null;
  downloadUrl: string | null;
  explicit: boolean;
  isrc: string | null;
  genres: string[];
  source: 'spotify' | 'ytmusic';
}

export interface SpotdlStatusPayload {
  available: boolean;
  running: boolean;
  version?: string;
  ffmpeg?: boolean;
  deno?: boolean;
  officialSpotifyApi?: boolean;
  error?: string;
}

export interface SpotdlArtworkResult {
  artwork: Array<{
    id: string;
    url: string;
    thumbUrl: string;
    trackName: string;
    artistName: string;
    albumName: string;
    width?: number;
    height?: number;
  }>;
  images: Array<{
    id: string;
    url: string;
    thumbUrl: string;
    title: string;
    width?: number;
    height?: number;
  }>;
}

export interface SpotdlLyricsResult {
  found: boolean;
  lyrics?: string;
  synced?: boolean;
  source?: string;
}

interface BridgeState {
  url: string;
  token: string;
  process: ChildProcess | null;
}

const READY_PREFIX = '__EV_BRIDGE_READY__ ';
const START_TIMEOUT_MS = 30_000;

let activeBridge: BridgeState | null = null;
let startPromise: Promise<BridgeState> | null = null;
let exitHookRegistered = false;

function findSpotifyDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'spotify'),
    path.resolve(import.meta.dirname ?? process.cwd(), '..', '..', 'spotify'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'echovault_bridge.py'))) {
      return dir;
    }
  }
  return null;
}

function findPythonBinary(spotifyDir: string): string | null {
  const fromEnv = (process.env.SPOTDL_PYTHON || '').trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const venvCandidates = [
    path.join(spotifyDir, '.venv', 'Scripts', 'python.exe'),
    path.join(spotifyDir, '.venv', 'bin', 'python'),
    path.join(spotifyDir, '.venv', 'bin', 'python3'),
  ];
  for (const py of venvCandidates) {
    if (fs.existsSync(py)) return py;
  }

  return null;
}

export function isSpotdlAvailable(): boolean {
  if ((process.env.SPOTDL_BRIDGE_URL || '').trim()) return true;
  const dir = findSpotifyDir();
  if (!dir) return false;
  return findPythonBinary(dir) !== null;
}

function stopBridge(): void {
  const bridge = activeBridge;
  activeBridge = null;
  if (bridge?.process && !bridge.process.killed) {
    try {
      bridge.process.kill('SIGTERM');
    } catch {
      // Ignore already exited processes
    }
  }
}

function registerExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', stopBridge);
  process.once('SIGINT', () => {
    stopBridge();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    stopBridge();
    process.exit(0);
  });
}

async function ensureBridge(): Promise<BridgeState> {
  const externalUrl = (process.env.SPOTDL_BRIDGE_URL || '').trim().replace(/\/+$/, '');
  if (externalUrl) {
    return {
      url: externalUrl,
      token: (process.env.EV_BRIDGE_TOKEN || '').trim(),
      process: null,
    };
  }

  if (activeBridge && activeBridge.process && activeBridge.process.exitCode === null) {
    return activeBridge;
  }

  if (startPromise) return startPromise;

  startPromise = (async () => {
    const spotifyDir = findSpotifyDir();
    if (!spotifyDir) {
      throw new Error('Spotify integration folder (spotify/echovault_bridge.py) not found.');
    }
    const pythonBin = findPythonBinary(spotifyDir);
    if (!pythonBin) {
      throw new Error('Python virtual environment not found in spotify/.venv.');
    }

    const scriptPath = path.join(spotifyDir, 'echovault_bridge.py');
    const token = crypto.randomBytes(24).toString('hex');
    const existingPythonPath = process.env.PYTHONPATH || '';
    const pythonPath = existingPythonPath
      ? `${spotifyDir}${path.delimiter}${existingPythonPath}`
      : spotifyDir;

    const child = spawn(pythonBin, [scriptPath], {
      cwd: spotifyDir,
      env: {
        ...process.env,
        PYTHONPATH: pythonPath,
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        EV_BRIDGE_TOKEN: token,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    registerExitHook();

    let lastStderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      lastStderr = (lastStderr + text).slice(-2000);
      if (process.env.DEBUG_SPOTDL === 'true') {
        process.stderr.write(text);
      }
    });

    const bridgeState = await new Promise<BridgeState>((resolve, reject) => {
      let settled = false;
      const rl = readline.createInterface({ input: child.stdout });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        rl.close();
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        reject(new Error(`spotDL bridge timed out while starting. ${lastStderr.trim()}`));
      }, START_TIMEOUT_MS);

      rl.on('line', (line) => {
        if (settled) return;
        if (!line.startsWith(READY_PREFIX)) return;
        settled = true;
        clearTimeout(timer);
        rl.close();
        try {
          const info = JSON.parse(line.slice(READY_PREFIX.length)) as { port?: number };
          if (!info.port) {
            reject(new Error('spotDL bridge did not report a valid port.'));
            return;
          }
          resolve({
            url: `http://127.0.0.1:${info.port}`,
            token,
            process: child,
          });
        } catch (err) {
          reject(err);
        }
      });

      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rl.close();
        reject(err);
      });

      child.once('exit', (code) => {
        if (activeBridge?.process === child) {
          activeBridge = null;
        }
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rl.close();
        reject(
          new Error(
            `spotDL bridge exited with code ${code ?? 'unknown'}. ${lastStderr.trim()}`
          )
        );
      });
    });

    activeBridge = bridgeState;
    return bridgeState;
  })();

  try {
    return await startPromise;
  } finally {
    startPromise = null;
  }
}

async function bridgeFetch(
  endpoint: string,
  init: RequestInit = {},
  timeoutMs = 20_000
): Promise<Response> {
  const bridge = await ensureBridge();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    if (bridge.token) headers.set('X-EV-Token', bridge.token);
    return await fetch(`${bridge.url}${endpoint}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function getSpotdlStatus(): Promise<SpotdlStatusPayload> {
  if (!isSpotdlAvailable()) {
    return {
      available: false,
      running: false,
      error: 'spotDL Python environment not found.',
    };
  }
  try {
    const res = await bridgeFetch('/health', {}, 25_000);
    if (!res.ok) {
      return {
        available: true,
        running: false,
        error: `Bridge returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      version?: string;
      ffmpeg?: boolean;
      deno?: boolean;
      officialSpotifyApi?: boolean;
    };
    return {
      available: true,
      running: true,
      version: data.version,
      ffmpeg: Boolean(data.ffmpeg),
      deno: Boolean(data.deno),
      officialSpotifyApi: Boolean(data.officialSpotifyApi),
    };
  } catch (err) {
    return {
      available: true,
      running: false,
      error: err instanceof Error ? err.message : 'Failed to start spotDL bridge.',
    };
  }
}

export async function spotdlSearch(
  query: string,
  limit = 12
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isSpotdlAvailable()) {
    return {
      status: 503,
      body: { available: false, tracks: [], error: 'spotDL integration is not available.' },
    };
  }
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit || 12)));
  const res = await bridgeFetch(
    `/search?q=${encodeURIComponent(query)}&limit=${safeLimit}`,
    {},
    30_000
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: { available: true, ...body } };
}

export async function spotdlResolve(
  query: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!isSpotdlAvailable()) {
    return {
      status: 503,
      body: { available: false, tracks: [], error: 'spotDL integration is not available.' },
    };
  }
  const res = await bridgeFetch(
    '/resolve',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    },
    45_000
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: { available: true, ...body } };
}

export async function spotdlDownload(
  payload: Record<string, unknown>
): Promise<Response> {
  if (!isSpotdlAvailable()) {
    throw new Error('spotDL integration is not available.');
  }
  const bridge = await ensureBridge();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (bridge.token) headers['X-EV-Token'] = bridge.token;

  // Downloads can take 30-120s depending on audio conversion & network speed.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    return await fetch(`${bridge.url}/download`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function spotdlFetchArtwork(
  title: string,
  artist: string
): Promise<SpotdlArtworkResult> {
  if (!isSpotdlAvailable()) return { artwork: [], images: [] };
  // Never block mediaArt on cold-starting Python unless the bridge is already running.
  if (!activeBridge && !(process.env.SPOTDL_BRIDGE_URL || '').trim()) {
    return { artwork: [], images: [] };
  }
  try {
    const res = await bridgeFetch(
      '/artwork',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, artist }),
      },
      6_000
    );
    if (!res.ok) return { artwork: [], images: [] };
    const data = (await res.json()) as Partial<SpotdlArtworkResult>;
    return {
      artwork: Array.isArray(data.artwork) ? data.artwork : [],
      images: Array.isArray(data.images) ? data.images : [],
    };
  } catch {
    return { artwork: [], images: [] };
  }
}

export async function spotdlFetchLyrics(
  title: string,
  artist: string,
  album?: string,
  duration?: number
): Promise<SpotdlLyricsResult> {
  if (!isSpotdlAvailable()) return { found: false };
  if (!activeBridge && !(process.env.SPOTDL_BRIDGE_URL || '').trim()) {
    return { found: false };
  }
  try {
    const res = await bridgeFetch(
      '/lyrics',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, artist, album: album || '', duration }),
      },
      8_000
    );
    if (!res.ok) return { found: false };
    const data = (await res.json()) as SpotdlLyricsResult;
    return data && data.found ? data : { found: false };
  } catch {
    return { found: false };
  }
}
