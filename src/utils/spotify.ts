import { SpotifyLikedTrack, TrackRecord } from '../types/music';

const SPOTIFY_CLIENT_ID_KEY = 'echovault_spotify_client_id';
const SPOTIFY_TOKENS_KEY = 'echovault_spotify_tokens_v1';
const SPOTIFY_PKCE_VERIFIER_KEY = 'echovault_spotify_pkce_verifier';
const SPOTIFY_PKCE_STATE_KEY = 'echovault_spotify_pkce_state';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

interface StoredSpotifyTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // epoch ms
  clientId: string;
}

export function getSpotifyRedirectUri(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:3000/spotify';
  return `${window.location.origin}/spotify`;
}

export function getSavedSpotifyClientId(): string {
  try {
    return (
      localStorage.getItem(SPOTIFY_CLIENT_ID_KEY)?.trim() ||
      (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined)?.trim() ||
      ''
    );
  } catch {
    return '';
  }
}

export function saveSpotifyClientId(clientId: string): void {
  try {
    const trimmed = clientId.trim();
    if (trimmed) {
      localStorage.setItem(SPOTIFY_CLIENT_ID_KEY, trimmed);
    } else {
      localStorage.removeItem(SPOTIFY_CLIENT_ID_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredTokens(): StoredSpotifyTokens | null {
  try {
    const raw = localStorage.getItem(SPOTIFY_TOKENS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSpotifyTokens;
    return parsed?.accessToken ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredTokens(tokens: StoredSpotifyTokens): void {
  try {
    localStorage.setItem(SPOTIFY_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore storage errors
  }
}

export function hasSpotifySession(): boolean {
  const tokens = readStoredTokens();
  if (!tokens) return false;
  return Boolean(tokens.refreshToken || tokens.expiresAt > Date.now() + 10_000);
}

export function disconnectSpotifySession(): void {
  try {
    localStorage.removeItem(SPOTIFY_TOKENS_KEY);
    sessionStorage.removeItem(SPOTIFY_PKCE_VERIFIER_KEY);
    sessionStorage.removeItem(SPOTIFY_PKCE_STATE_KEY);
  } catch {
    // ignore storage errors
  }
}

function generateRandomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Starts Spotify Authorization Code Flow with PKCE (requires user-library-read).
 */
export async function startSpotifyLogin(clientId: string): Promise<void> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Enter your Spotify App Client ID first.');
  }
  saveSpotifyClientId(cleanId);

  const verifier = generateRandomString(64);
  const state = generateRandomString(24);
  const challenge = await sha256Base64Url(verifier);

  sessionStorage.setItem(SPOTIFY_PKCE_VERIFIER_KEY, verifier);
  sessionStorage.setItem(SPOTIFY_PKCE_STATE_KEY, state);

  const params = new URLSearchParams({
    client_id: cleanId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    scope: 'user-library-read',
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    show_dialog: 'true',
  });

  window.location.assign(`${SPOTIFY_AUTH_URL}?${params.toString()}`);
}

/**
 * Exchanges the authorization code from /spotify?code=...&state=... for OAuth tokens.
 */
export async function exchangeSpotifyCode(
  code: string,
  returnedState: string | null,
  fallbackClientId?: string
): Promise<string> {
  const expectedState = sessionStorage.getItem(SPOTIFY_PKCE_STATE_KEY);
  const verifier = sessionStorage.getItem(SPOTIFY_PKCE_VERIFIER_KEY);

  sessionStorage.removeItem(SPOTIFY_PKCE_STATE_KEY);
  sessionStorage.removeItem(SPOTIFY_PKCE_VERIFIER_KEY);

  if (!verifier) {
    throw new Error('Spotify login session expired. Please click Connect Spotify again.');
  }
  if (expectedState && returnedState !== expectedState) {
    throw new Error('Spotify login state mismatch. Please try connecting again.');
  }

  const clientId = (fallbackClientId || getSavedSpotifyClientId()).trim();
  if (!clientId) {
    throw new Error('Missing Spotify Client ID for token exchange.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getSpotifyRedirectUri(),
    code_verifier: verifier,
  });

  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Spotify authorization failed.');
  }

  writeStoredTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    clientId,
  });

  return data.access_token;
}

export async function getValidSpotifyAccessToken(): Promise<string | null> {
  const tokens = readStoredTokens();
  if (!tokens) return null;

  if (tokens.expiresAt > Date.now() + 30_000) {
    return tokens.accessToken;
  }

  if (!tokens.refreshToken) {
    return null;
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
    client_id: tokens.clientId,
  });

  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    disconnectSpotifySession();
    return null;
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  if (!data.access_token) {
    disconnectSpotifySession();
    return null;
  }

  writeStoredTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token || tokens.refreshToken,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    clientId: tokens.clientId,
  });

  return data.access_token;
}

export async function fetchSpotifyProfile(
  accessToken: string
): Promise<{ displayName?: string; avatarUrl?: string }> {
  const res = await fetch(`${SPOTIFY_API_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return {};
  const data = (await res.json()) as {
    display_name?: string;
    id?: string;
    images?: Array<{ url?: string }>;
  };
  return {
    displayName: data.display_name || data.id || undefined,
    avatarUrl: data.images?.[0]?.url || undefined,
  };
}

interface SpotifyApiSavedTrackResponse {
  items: Array<{
    added_at: string;
    track: {
      id: string | null;
      name: string;
      duration_ms: number;
      artists: Array<{ name: string }>;
      album?: {
        name?: string;
        images?: Array<{ url: string; width?: number }>;
      };
      external_urls?: { spotify?: string };
      external_ids?: { isrc?: string };
    } | null;
  }>;
  next: string | null;
  total: number;
}

export async function fetchAllSpotifyLikedTracks(
  accessToken: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<SpotifyLikedTrack[]> {
  const collected: SpotifyLikedTrack[] = [];
  let nextUrl: string | null = `${SPOTIFY_API_BASE}/me/tracks?limit=50&offset=0`;

  while (nextUrl) {
    const res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (res.status === 401) {
      throw new Error('Spotify session expired. Please reconnect Spotify.');
    }
    if (res.status === 403) {
      let detail = '';
      try {
        const errBody = (await res.json()) as { error?: { message?: string } };
        detail = errBody?.error?.message || '';
      } catch {
        detail = '';
      }
      throw new Error(
        `Spotify denied access to Liked Songs${detail ? ` (${detail})` : ''}. Check that your exact Spotify email is added under User Management in the Spotify Dashboard and that the app owner has Spotify Premium (required by Spotify for Development Mode), or use Import JSON / CSV.`
      );
    }
    if (!res.ok) {
      throw new Error(`Spotify API error (${res.status}).`);
    }

    const page = (await res.json()) as SpotifyApiSavedTrackResponse;

    for (let i = 0; i < page.items.length; i++) {
      const item = page.items[i];
      const t = item.track;
      if (!t || !t.name) continue;
      const artists = (t.artists || []).map((a) => a.name).filter(Boolean);
      const images = t.album?.images || [];
      const mediumImg =
        images.find((img) => (img.width ?? 0) >= 200 && (img.width ?? 0) <= 400) ||
        images[0];

      collected.push({
        id: t.id || `sp_${collected.length}_${t.name.toLowerCase().replace(/\W+/g, '_')}`,
        title: t.name,
        artist: artists.join(', ') || 'Unknown Artist',
        artists,
        album: t.album?.name || 'Single',
        durationMs: t.duration_ms || 0,
        addedAt: item.added_at || '',
        artworkUrl: mediumImg?.url,
        spotifyUrl: t.external_urls?.spotify,
        isrc: t.external_ids?.isrc,
      });
    }

    onProgress?.(collected.length, page.total || collected.length);
    nextUrl = page.next;
  }

  return collected;
}

/**
 * Parses CSV row respecting quoted fields with embedded commas or escaped quotes.
 */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function makeImportedId(title: string, artist: string, idx: number): string {
  const slug = `${artist}_${title}`.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 48);
  return `sp_imp_${idx}_${slug}`;
}

/**
 * Parses Spotify Liked Songs from:
 * 1. Spotify Privacy Export `YourLibrary.json` (`{ tracks: [{ artist, album, track, uri }] }`)
 * 2. Exportify `.csv` (`Track Name`, `Artist Name(s)`, `Album Name`, `Duration (ms)`, `Added At`, `Track URI`)
 * 3. Custom JSON array of tracks (`[{ title/name/track, artist/artists, album }]`)
 * 4. Plain text list (`Artist - Title` per line)
 */
export function parseSpotifyExportFile(rawText: string, fileName: string): SpotifyLikedTrack[] {
  const lower = fileName.toLowerCase();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('The selected Spotify file is empty.');
  }

  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    const rawItems: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { tracks?: unknown }).tracks)
        ? ((parsed as { tracks: Array<Record<string, unknown>> }).tracks)
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
          ? ((parsed as { items: Array<Record<string, unknown>> }).items)
          : [];

    const out: SpotifyLikedTrack[] = [];
    for (let i = 0; i < rawItems.length; i++) {
      const entry = rawItems[i];
      const trackObj =
        entry && typeof entry.track === 'object' && entry.track !== null
          ? (entry.track as Record<string, unknown>)
          : entry;

      const title = String(
        trackObj.track ?? trackObj.name ?? trackObj.title ?? entry.track ?? ''
      ).trim();
      if (!title) continue;

      const rawArtists = Array.isArray(trackObj.artists)
        ? trackObj.artists
            .map((a) => (typeof a === 'string' ? a : String((a as { name?: string })?.name || '')))
            .filter(Boolean)
        : String(trackObj.artist ?? trackObj.artistName ?? 'Unknown Artist')
            .split(/[,;]/)
            .map((s) => s.trim())
            .filter(Boolean);

      const artist = rawArtists.join(', ') || 'Unknown Artist';
      const album = String(
        typeof trackObj.album === 'object' && trackObj.album !== null
          ? (trackObj.album as { name?: string }).name || 'Single'
          : trackObj.album || 'Single'
      ).trim();

      const uri = String(trackObj.uri || trackObj.spotifyUri || '');
      const uriMatch = uri.match(/spotify:track:([A-Za-z0-9]+)/);
      const id = String(trackObj.id || uriMatch?.[1] || makeImportedId(title, artist, i));
      const spotifyUrl = uriMatch
        ? `https://open.spotify.com/track/${uriMatch[1]}`
        : typeof (trackObj.external_urls as { spotify?: string } | undefined)?.spotify === 'string'
          ? (trackObj.external_urls as { spotify: string }).spotify
          : undefined;

      out.push({
        id,
        title,
        artist,
        artists: rawArtists,
        album,
        durationMs: Number(trackObj.duration_ms ?? trackObj.durationMs ?? 0) || 0,
        addedAt: String(entry.added_at ?? entry.addedAt ?? ''),
        artworkUrl:
          typeof trackObj.artworkUrl === 'string'
            ? trackObj.artworkUrl
            : (trackObj.album as { images?: Array<{ url?: string }> } | undefined)?.images?.[0]?.url,
        spotifyUrl,
      });
    }

    if (out.length === 0) {
      throw new Error('No tracks were found in that JSON file.');
    }
    return out;
  }

  if (lower.endsWith('.csv') || trimmed.split('\n')[0]?.includes(',')) {
    const rows = parseCsvRows(trimmed);
    if (rows.length < 2) {
      throw new Error('CSV file has no track rows.');
    }
    const header = rows[0].map((h) => h.toLowerCase().trim());
    const findCol = (patterns: string[]) =>
      header.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));

    const titleCol = findCol(['track name', 'title', 'song', 'name']);
    const artistCol = findCol(['artist name', 'artist', 'artists']);
    const albumCol = findCol(['album name', 'album']);
    const durCol = findCol(['duration (ms)', 'duration_ms', 'duration']);
    const addedCol = findCol(['added at', 'added_at', 'added']);
    const uriCol = findCol(['track uri', 'spotify uri', 'uri']);
    const imgCol = findCol(['album image url', 'image url', 'artwork']);

    if (titleCol === -1) {
      throw new Error('Could not find a "Track Name" or "Title" column in the CSV.');
    }

    const out: SpotifyLikedTrack[] = [];
    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i];
      const title = (cols[titleCol] || '').trim();
      if (!title) continue;
      const artistRaw = (artistCol >= 0 ? cols[artistCol] : '') || 'Unknown Artist';
      const artists = artistRaw
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const artist = artists.join(', ') || 'Unknown Artist';
      const album = (albumCol >= 0 ? cols[albumCol] : '') || 'Single';
      const durVal = durCol >= 0 ? Number(cols[durCol]) : 0;
      const uri = uriCol >= 0 ? cols[uriCol] || '' : '';
      const uriMatch = uri.match(/spotify:track:([A-Za-z0-9]+)/);
      const id = uriMatch?.[1] || makeImportedId(title, artist, i);

      out.push({
        id,
        title,
        artist,
        artists,
        album,
        durationMs: Number.isFinite(durVal) ? durVal : 0,
        addedAt: addedCol >= 0 ? cols[addedCol] || '' : '',
        artworkUrl: imgCol >= 0 && cols[imgCol]?.startsWith('http') ? cols[imgCol] : undefined,
        spotifyUrl: uriMatch ? `https://open.spotify.com/track/${uriMatch[1]}` : undefined,
      });
    }

    if (out.length === 0) {
      throw new Error('No tracks were found in that CSV file.');
    }
    return out;
  }

  // Plain text fallback: "Artist - Title" or "Title" per line
  const lines = trimmed
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const out: SpotifyLikedTrack[] = lines.map((line, i) => {
    const dashParts = line.split(/\s+[-–—]\s+/);
    const artist = dashParts.length >= 2 ? dashParts[0].trim() : 'Unknown Artist';
    const title = dashParts.length >= 2 ? dashParts.slice(1).join(' - ').trim() : line;
    return {
      id: makeImportedId(title, artist, i),
      title,
      artist,
      artists: artist === 'Unknown Artist' ? [] : [artist],
      album: 'Spotify Liked',
      durationMs: 0,
      addedAt: '',
    };
  });

  if (out.length === 0) {
    throw new Error('No track lines were found in the file.');
  }
  return out;
}

/**
 * Normalizes track title / artist strings so remasters, featured tags, and punctuation
 * don't prevent matching a Spotify Liked Song against a locally downloaded file.
 */
export function normalizeTrackField(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:feat\.?|ft\.?|featuring|with|remaster(?:ed)?|deluxe|explicit|clean|bonus track|radio edit|album version|mono|stereo)[^)]*\)/gi, ' ')
    .replace(/\[(?:feat\.?|ft\.?|featuring|remaster(?:ed)?|explicit|clean)[^\]]*\]/gi, ' ')
    .replace(/\s[-–—]\s*(?:remaster(?:ed)?(?:\s*\d{4})?|radio edit|single version|bonus track|live).*$/i, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function artistsMatch(spTrack: SpotifyLikedTrack, localTrack: TrackRecord): boolean {
  const localArtist = normalizeTrackField(localTrack.artist || '');
  if (!localArtist || localArtist === 'unknown artist') return true;

  const spCandidates = [
    spTrack.artist,
    ...(spTrack.artists || []),
  ]
    .map(normalizeTrackField)
    .filter(Boolean);

  if (spCandidates.length === 0) return true;

  return spCandidates.some(
    (cand) => cand === localArtist || localArtist.includes(cand) || cand.includes(localArtist)
  );
}

export interface SpotifyVaultDiff {
  matchedById: Record<string, TrackRecord>;
  downloadedTracks: SpotifyLikedTrack[];
  missingTracks: SpotifyLikedTrack[];
}

export function computeSpotifyVaultDiff(
  spotifyTracks: SpotifyLikedTrack[],
  vaultTracks: TrackRecord[]
): SpotifyVaultDiff {
  const byNormTitle = new Map<string, TrackRecord[]>();
  const byNormFilename = new Map<string, TrackRecord>();

  for (const vt of vaultTracks) {
    const normTitle = normalizeTrackField(vt.title);
    if (normTitle) {
      const arr = byNormTitle.get(normTitle) || [];
      arr.push(vt);
      byNormTitle.set(normTitle, arr);
    }
    const baseFile = normalizeTrackField(vt.fileName.replace(/\.[^.]+$/, ''));
    if (baseFile) {
      byNormFilename.set(baseFile, vt);
    }
  }

  const matchedById: Record<string, TrackRecord> = {};
  const downloadedTracks: SpotifyLikedTrack[] = [];
  const missingTracks: SpotifyLikedTrack[] = [];

  for (const sp of spotifyTracks) {
    const normTitle = normalizeTrackField(sp.title);
    const titleCandidates = normTitle ? byNormTitle.get(normTitle) || [] : [];

    // Match by title (prefer artist+title match if multiple songs share the same title)
    let matched =
      titleCandidates.find((vt) => artistsMatch(sp, vt)) ||
      titleCandidates[0] ||
      null;

    if (!matched && normTitle && normTitle.length >= 3) {
      // Fallback: check if any local audio filename matches or contains the normalized song title
      for (const [fname, vt] of byNormFilename.entries()) {
        if (fname === normTitle || fname.includes(normTitle)) {
          matched = vt;
          break;
        }
      }
    }

    if (matched) {
      matchedById[sp.id] = matched;
      downloadedTracks.push(sp);
    } else {
      missingTracks.push(sp);
    }
  }

  return { matchedById, downloadedTracks, missingTracks };
}

export async function resolveSpotifyLinksFree(
  input: string
): Promise<{
  tracks: SpotifyLikedTrack[];
  sourceLabel: string;
  truncatedByEmbedLimit?: boolean;
}> {
  const res = await fetch('/api/spotify/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
  });

  const data = (await res.json()) as {
    tracks?: SpotifyLikedTrack[];
    sourceLabel?: string;
    truncatedByEmbedLimit?: boolean;
    error?: string;
  };

  if (!res.ok || !Array.isArray(data.tracks)) {
    throw new Error(data.error || 'Could not resolve those Spotify links.');
  }

  return {
    tracks: data.tracks,
    sourceLabel: data.sourceLabel || `${data.tracks.length} Spotify Tracks`,
    truncatedByEmbedLimit: Boolean(data.truncatedByEmbedLimit),
  };
}

export function formatMissingSongsText(missingTracks: SpotifyLikedTrack[]): string {
  return missingTracks.map((t) => `${t.artist} - ${t.title}`).join('\n');
}

export function downloadMissingSongsFile(missingTracks: SpotifyLikedTrack[]): void {
  const content = formatMissingSongsText(missingTracks);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `echovault-missing-spotify-songs-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
