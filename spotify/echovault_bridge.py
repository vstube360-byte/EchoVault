"""
EchoVault <-> spotDL local HTTP bridge.

Runs inside spotify/.venv as a localhost FastAPI service spawned lazily by
EchoVault's Express server (server.ts). Exposes search, URL resolution, audio
downloading with embedded metadata/cover art, official Spotify artwork lookup,
and extra lyrics providers using spotDL v4.6.0.

All diagnostic output goes to stderr; stdout emits exactly one readiness line:
    __EV_BRIDGE_READY__ {"port": <int>, "pid": <int>}
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import shutil
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure spotify/ is importable even if editable .pth points to an old path.
SPOTIFY_DIR = Path(__file__).resolve().parent
if str(SPOTIFY_DIR) not in sys.path:
    sys.path.insert(0, str(SPOTIFY_DIR))

# Keep stdout clean for the single readiness handshake line.
_REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr

logging.basicConfig(
    level=logging.INFO,
    format="[ev-spotdl] %(levelname)s %(message)s",
    stream=sys.stderr,
)
logger = logging.getLogger("echovault_bridge")
# Ensure yt-dlp diagnostics logged through spotDL's YTDLLogger reach Render stderr logs.
logging.getLogger("spotdl.providers.audio.base").setLevel(logging.DEBUG)
logging.getLogger("spotdl.download.downloader").setLevel(logging.INFO)

import uvicorn
from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from ytmusicapi import YTMusic

from spotdl._version import __version__ as SPOTDL_VERSION
from spotdl.download.downloader import Downloader
from spotdl.providers.lyrics import AzLyrics, Genius, MusixMatch, Synced
from spotdl.types.album import Album
from spotdl.types.artist import Artist
from spotdl.types.playlist import Playlist
from spotdl.types.song import Song
from spotdl.utils.config import get_spotdl_path
from spotdl.utils.deno import get_deno_path
from spotdl.utils.ffmpeg import FFMPEG_FORMATS, get_ffmpeg_path
from spotdl.utils.search import create_ytm_album, create_ytm_playlist, get_search_results, get_simple_songs
from spotdl.utils.spotify import SpotifyClient

BRIDGE_TOKEN = (os.environ.get("EV_BRIDGE_TOKEN") or "").strip()
OFFICIAL_SPOTIFY_CLIENT_ID = (os.environ.get("SPOTIFY_CLIENT_ID") or "").strip()
OFFICIAL_SPOTIFY_CLIENT_SECRET = (os.environ.get("SPOTIFY_CLIENT_SECRET") or "").strip()
GENIUS_TOKEN = (os.environ.get("GENIUS_TOKEN") or "").strip()

_spotify_lock = threading.Lock()
_spotify_initialized = False
_ytm_lock = threading.Lock()
_ytm_client: Optional[YTMusic] = None
_download_semaphore = asyncio.Semaphore(2)
_ALLOWED_FORMATS = set(FFMPEG_FORMATS.keys())
_LRC_TIME_RE = re.compile(r"\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]")


def _check_auth(x_ev_token: Optional[str]) -> None:
    if BRIDGE_TOKEN and x_ev_token != BRIDGE_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized bridge request")


def _resolve_cookie_file() -> Optional[str]:
    candidates = [
        (os.environ.get("YTDLP_COOKIES_PATH") or "").strip(),
        "/etc/secrets/cookies.txt",
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return candidate
    return None


def _resolve_yt_dlp_args(for_youtube: bool = True) -> str:
    custom = (os.environ.get("YTDLP_ARGS") or "").strip()
    if custom:
        return custom
    if for_youtube:
        return '--verbose --extractor-args "youtube:player_client=android,web_embedded"'
    return "--verbose"


def _resolve_ffmpeg_binary() -> Optional[str]:
    which_path = shutil.which("ffmpeg")
    if which_path:
        return which_path
    try:
        local = get_ffmpeg_path()
        if local and local.exists():
            return str(local)
    except Exception:
        pass
    candidate = get_spotdl_path() / ("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")
    if candidate.exists():
        return str(candidate)
    return None


def _resolve_deno_binary() -> Optional[str]:
    which_path = shutil.which("deno")
    if which_path:
        return which_path
    try:
        local = get_deno_path()
        if local and local.exists():
            return str(local)
    except Exception:
        pass
    candidate = get_spotdl_path() / ("deno.exe" if sys.platform == "win32" else "deno")
    if candidate.exists():
        return str(candidate)
    return None


def _ensure_spotify() -> Any:
    global _spotify_initialized
    with _spotify_lock:
        if not _spotify_initialized:
            use_official = bool(OFFICIAL_SPOTIFY_CLIENT_ID and OFFICIAL_SPOTIFY_CLIENT_SECRET)
            logger.info(
                "Initializing SpotifyClient (mode=%s)",
                "official" if use_official else "spotipyfree",
            )
            SpotifyClient.init(
                client_id=OFFICIAL_SPOTIFY_CLIENT_ID or "00000000000000000000000000000000",
                client_secret=OFFICIAL_SPOTIFY_CLIENT_SECRET or "00000000000000000000000000000000",
                use_official_api=use_official,
                no_cache=True,
                max_retries=2,
            )
            _spotify_initialized = True
        return SpotifyClient()


def _get_ytm() -> YTMusic:
    global _ytm_client
    with _ytm_lock:
        if _ytm_client is None:
            _ytm_client = YTMusic()
        return _ytm_client


def _serialize_song(song: Song, source: str = "spotify") -> Dict[str, Any]:
    artists = [a for a in (song.artists or []) if a]
    primary_artist = song.artist or (artists[0] if artists else "Unknown Artist")
    if not artists and primary_artist:
        artists = [primary_artist]
    raw_id = song.song_id or song.url or song.download_url or f"{primary_artist}-{song.name}"
    return {
        "id": f"{source}:{raw_id}",
        "title": song.name or "Untitled Track",
        "artist": ", ".join(artists) if artists else primary_artist,
        "artists": artists,
        "album": song.album_name or "Singles",
        "year": int(song.year) if song.year else None,
        "duration": int(song.duration) if song.duration else 0,
        "coverUrl": song.cover_url or None,
        "url": song.url or None,
        "downloadUrl": song.download_url or None,
        "explicit": bool(song.explicit) if song.explicit is not None else False,
        "isrc": song.isrc or None,
        "genres": list(song.genres or []),
        "source": source,
    }


def _cleanup_dir(path: str) -> None:
    try:
        shutil.rmtree(path, ignore_errors=True)
    except Exception:
        pass


def _is_spotify_url(raw: str) -> bool:
    s = re.sub(r"/intl-\w+/", "/", raw.strip())
    return (
        "open.spotify.com/" in s
        or s.startswith("https://spotify.link/")
        or s.startswith("http://spotify.link/")
    )


def _is_ytm_url(raw: str) -> bool:
    s = raw.strip()
    return (
        "music.youtube.com/watch?v=" in s
        or "youtube.com/playlist?list=" in s
        or "youtube.com/browse/VLPL" in s
    )


def _search_ytm_tracks(query: str, limit: int = 12) -> List[Dict[str, Any]]:
    try:
        ytm = _get_ytm()
        raw_items = ytm.search(query, filter="songs", ignore_spelling=True, limit=limit)
    except Exception as exc:
        logger.warning("YTMusic search failed for %r: %s", query, exc)
        return []

    out: List[Dict[str, Any]] = []
    for item in raw_items or []:
        video_id = item.get("videoId")
        if not video_id:
            continue
        title = (item.get("title") or "").strip()
        if not title:
            continue
        artists = [
            a["name"].strip()
            for a in (item.get("artists") or [])
            if isinstance(a, dict) and a.get("name")
        ]
        artist_str = ", ".join(artists) if artists else "Unknown Artist"
        album_obj = item.get("album")
        album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
        thumbs = item.get("thumbnails") or []
        cover_url = thumbs[-1].get("url") if thumbs and isinstance(thumbs[-1], dict) else None
        if isinstance(cover_url, str) and "googleusercontent.com" in cover_url:
            cover_url = re.sub(r"=w\d+-h\d+[^?]*", "=w544-h544-l90-rj", cover_url)
        dur = item.get("duration_seconds")
        if not isinstance(dur, (int, float)):
            dur_str = item.get("duration") or ""
            parts = [p for p in str(dur_str).split(":") if p.isdigit()]
            if len(parts) == 2:
                dur = int(parts[0]) * 60 + int(parts[1])
            elif len(parts) == 3:
                dur = int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
            else:
                dur = 0
        out.append(
            {
                "id": f"ytmusic:{video_id}",
                "title": title,
                "artist": artist_str,
                "artists": artists or [artist_str],
                "album": album_name or "YouTube Music",
                "year": None,
                "duration": int(dur or 0),
                "coverUrl": cover_url,
                "url": None,
                "downloadUrl": f"https://music.youtube.com/watch?v={video_id}",
                "explicit": bool(item.get("isExplicit", False)),
                "isrc": None,
                "genres": [],
                "source": "ytmusic",
            }
        )
        if len(out) >= limit:
            break
    return out


class ResolveRequest(BaseModel):
    query: str


class DownloadRequest(BaseModel):
    url: Optional[str] = None
    downloadUrl: Optional[str] = None
    title: Optional[str] = None
    artist: Optional[str] = None
    artists: Optional[List[str]] = None
    album: Optional[str] = None
    year: Optional[int] = None
    duration: Optional[int] = None
    coverUrl: Optional[str] = None
    isrc: Optional[str] = None
    genres: Optional[List[str]] = None
    format: Optional[str] = "mp3"
    includeLyrics: Optional[bool] = True


class ArtworkRequest(BaseModel):
    title: str
    artist: Optional[str] = ""


class LyricsRequest(BaseModel):
    title: str
    artist: Optional[str] = ""
    album: Optional[str] = ""
    duration: Optional[int] = None


app = FastAPI(title="EchoVault spotDL Bridge", docs_url=None, redoc_url=None)


@app.get("/health")
def health():
    # Intentionally unauthenticated so Render / load-balancer health checks pass.
    ffmpeg_path = _resolve_ffmpeg_binary()
    deno_path = _resolve_deno_binary()
    cookie_file = _resolve_cookie_file()
    return {
        "ok": True,
        "version": SPOTDL_VERSION,
        "ffmpeg": bool(ffmpeg_path),
        "deno": bool(deno_path),
        "cookiesConfigured": bool(cookie_file),
        "spotifyInitialized": _spotify_initialized,
        "officialSpotifyApi": bool(OFFICIAL_SPOTIFY_CLIENT_ID and OFFICIAL_SPOTIFY_CLIENT_SECRET),
    }


@app.get("/search")
def search_tracks(
    q: str = Query(..., min_length=1, max_length=300),
    limit: int = Query(default=12, ge=1, le=25),
    x_ev_token: Optional[str] = Header(default=None),
):
    _check_auth(x_ev_token)
    query = q.strip()
    if not query:
        return {"tracks": [], "source": "none"}

    # Try Spotify first (SpotipyFree / official API), then supplement or fall back to YouTube Music.
    spotify_tracks: List[Dict[str, Any]] = []
    spotify_error: Optional[str] = None
    try:
        _ensure_spotify()
        songs = get_search_results(query, fetch_details=False, limit=limit)
        spotify_tracks = [_serialize_song(s, "spotify") for s in songs]
    except Exception as exc:
        spotify_error = str(exc)
        logger.warning("Spotify search failed for %r: %s", query, exc)

    if spotify_tracks:
        return {
            "tracks": spotify_tracks[:limit],
            "source": "spotify",
        }

    ytm_tracks = _search_ytm_tracks(query, limit=limit)
    return {
        "tracks": ytm_tracks,
        "source": "ytmusic" if ytm_tracks else "none",
        **({"warning": spotify_error} if spotify_error and not ytm_tracks else {}),
    }


@app.post("/resolve")
def resolve_query(body: ResolveRequest, x_ev_token: Optional[str] = Header(default=None)):
    _check_auth(x_ev_token)
    raw = (body.query or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Query or URL is required.")

    # Normalize /intl-xx/ prefix on Spotify URLs
    normalized = re.sub(r"/intl-\w+/", "/", raw)

    # Resolve spotify.link short URLs first
    if "spotify.link/" in normalized:
        import requests

        try:
            resp = requests.head(normalized, allow_redirects=True, timeout=10)
            normalized = re.sub(r"/intl-\w+/", "/", resp.url)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Could not resolve short link: {exc}") from exc

    # Direct YouTube Music playlist / album handling
    if "youtube.com/playlist?list=" in normalized or "youtube.com/browse/VLPL" in normalized:
        ytm_url = normalized.replace("https://www.youtube.com/", "https://music.youtube.com/").replace(
            "https://youtube.com/", "https://music.youtube.com/"
        )
        try:
            if "?list=OLAK5uy_" in ytm_url:
                album = create_ytm_album(ytm_url, fetch_songs=False)
                return {
                    "kind": "album",
                    "name": album.name,
                    "url": album.url,
                    "coverUrl": None,
                    "tracks": [_serialize_song(s, "ytmusic") for s in album.songs],
                }
            playlist = create_ytm_playlist(ytm_url, fetch_songs=False)
            return {
                "kind": "playlist",
                "name": playlist.name,
                "url": playlist.url,
                "coverUrl": getattr(playlist, "cover_url", None),
                "tracks": [_serialize_song(s, "ytmusic") for s in playlist.songs],
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"YouTube Music resolve failed: {exc}") from exc

    # Direct YouTube Music single video
    if "music.youtube.com/watch?v=" in normalized:
        try:
            video_id = normalized.split("?v=", 1)[1].split("&", 1)[0]
            ytm = _get_ytm()
            data = ytm.get_song(video_id)
            vd = data.get("videoDetails") or {}
            title = vd.get("title") or "Untitled Track"
            author = vd.get("author") or "Unknown Artist"
            thumbs = ((vd.get("thumbnail") or {}).get("thumbnails")) or []
            cover_url = thumbs[-1].get("url") if thumbs else None
            length_sec = int(vd.get("lengthSeconds") or 0)
            song_obj = {
                "id": f"ytmusic:{video_id}",
                "title": title,
                "artist": author,
                "artists": [author],
                "album": "YouTube Music",
                "year": None,
                "duration": length_sec,
                "coverUrl": cover_url,
                "url": None,
                "downloadUrl": f"https://music.youtube.com/watch?v={video_id}",
                "explicit": False,
                "isrc": None,
                "genres": [],
                "source": "ytmusic",
            }
            return {
                "kind": "track",
                "name": title,
                "url": song_obj["downloadUrl"],
                "coverUrl": cover_url,
                "tracks": [song_obj],
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"YouTube Music track lookup failed: {exc}") from exc

    # Spotify URLs via spotDL
    _ensure_spotify()
    try:
        if "open.spotify.com" in normalized and "/playlist/" in normalized:
            pl = Playlist.from_url(normalized, fetch_songs=False)
            return {
                "kind": "playlist",
                "name": pl.name,
                "url": pl.url,
                "coverUrl": getattr(pl, "cover_url", None),
                "tracks": [_serialize_song(s, "spotify") for s in pl.songs],
            }
        if "open.spotify.com" in normalized and "/album/" in normalized:
            al = Album.from_url(normalized, fetch_songs=False)
            cover = next((s.cover_url for s in al.songs if s.cover_url), None)
            return {
                "kind": "album",
                "name": al.name,
                "url": al.url,
                "coverUrl": cover,
                "tracks": [_serialize_song(s, "spotify") for s in al.songs],
            }
        if "open.spotify.com" in normalized and "/artist/" in normalized:
            ar = Artist.from_url(normalized, fetch_songs=False)
            cover = next((s.cover_url for s in ar.songs if s.cover_url), None)
            return {
                "kind": "artist",
                "name": ar.name,
                "url": ar.url,
                "coverUrl": cover,
                "tracks": [_serialize_song(s, "spotify") for s in ar.songs],
            }
        if "open.spotify.com" in normalized and "/track/" in normalized:
            song = Song.from_url(normalized)
            return {
                "kind": "track",
                "name": song.name,
                "url": song.url,
                "coverUrl": song.cover_url,
                "tracks": [_serialize_song(song, "spotify")],
            }

        songs = get_simple_songs([normalized])
        return {
            "kind": "search",
            "name": normalized,
            "url": normalized,
            "coverUrl": songs[0].cover_url if songs else None,
            "tracks": [_serialize_song(s, "spotify") for s in songs],
        }
    except Exception as exc:
        logger.warning("Resolve failed for %r: %s", raw, exc)
        raise HTTPException(status_code=502, detail=f"Could not resolve link: {exc}") from exc


def _find_fast_ytm_url(title: str, artist: str, duration: int = 0) -> Optional[str]:
    """Fast (~0.5s) YTMusic song lookup to avoid spotDL's slow 8x yt-dlp view-count scraping."""
    query = f"{artist} - {title}".strip(" -")
    if not query:
        return None
    try:
        items = _get_ytm().search(query, filter="songs", ignore_spelling=True, limit=6)
    except Exception as exc:
        logger.debug("Fast YTM lookup failed for %r: %s", query, exc)
        return None

    best_url: Optional[str] = None
    best_score = -1e9
    title_low = title.lower()
    artist_low = (artist or "").split(",")[0].strip().lower()

    for item in items or []:
        video_id = item.get("videoId")
        if not video_id:
            continue
        item_title = (item.get("title") or "").lower()
        item_artists = " ".join(
            a.get("name", "") for a in (item.get("artists") or []) if isinstance(a, dict)
        ).lower()
        dur = item.get("duration_seconds")
        if not isinstance(dur, (int, float)):
            dur_str = str(item.get("duration") or "")
            parts = [p for p in dur_str.split(":") if p.isdigit()]
            if len(parts) == 2:
                dur = int(parts[0]) * 60 + int(parts[1])
            elif len(parts) == 3:
                dur = int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
            else:
                dur = 0

        score = 0.0
        if title_low and title_low in item_title:
            score += 40.0
        if artist_low and artist_low in item_artists:
            score += 30.0
        if duration > 0 and dur > 0:
            diff = abs(dur - duration)
            if diff <= 3:
                score += 25.0
            elif diff <= 10:
                score += 10.0
            else:
                score -= min(diff, 40.0)
        if score > best_score:
            best_score = score
            best_url = f"https://music.youtube.com/watch?v={video_id}"

    return best_url


def _build_song_for_download(body: DownloadRequest) -> Song:
    title = (body.title or "").strip()

    # Only call Song.from_url() when we don't already have metadata from /search or /resolve.
    # This saves ~18s per download and avoids unnecessary Spotify rate-limiting.
    if not title and body.url and "open.spotify.com" in body.url and "/track/" in body.url:
        _ensure_spotify()
        song = Song.from_url(re.sub(r"/intl-\w+/", "/", body.url))
        if body.downloadUrl:
            song.download_url = body.downloadUrl
        return song

    artists = [a for a in (body.artists or []) if a]
    if not artists and body.artist:
        artists = [part.strip() for part in body.artist.split(",") if part.strip()]
    if not artists:
        artists = ["Unknown Artist"]

    if not title:
        raise HTTPException(status_code=400, detail="Track title or Spotify URL is required.")

    download_url = body.downloadUrl or _find_fast_ytm_url(title, artists[0], int(body.duration or 0))

    return Song.from_missing_data(
        name=title,
        artists=artists,
        artist=artists[0],
        album_name=body.album or "Downloads",
        album_artist=artists[0],
        album_id="",
        duration=int(body.duration or 0),
        year=int(body.year) if body.year else 0,
        date=str(body.year) if body.year else "",
        genres=body.genres or [],
        disc_number=1,
        disc_count=1,
        track_number=1,
        tracks_count=1,
        song_id="",
        explicit=False,
        publisher="",
        url=body.url or "",
        isrc=body.isrc or "",
        cover_url=body.coverUrl,
        download_url=download_url,
    )


def _fetch_spotdl_lyrics(
    title: str,
    artists: List[str],
    album: str = "",
    duration: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    providers = [
        ("synced", Synced()),
        ("musixmatch", MusixMatch()),
        ("azlyrics", AzLyrics()),
    ]
    if GENIUS_TOKEN:
        providers.insert(0, ("genius", Genius(GENIUS_TOKEN)))

    for provider_name, provider in providers:
        try:
            text = provider.get_lyrics(title, artists)
            if isinstance(text, str) and text.strip():
                cleaned = text.strip()
                is_synced = bool(_LRC_TIME_RE.search(cleaned))
                return {
                    "lyrics": cleaned,
                    "synced": is_synced,
                    "source": provider_name,
                }
        except Exception as exc:
            logger.debug("Lyrics provider %s failed for %s: %s", provider_name, title, exc)
    return None


@app.post("/download")
async def download_track(
    body: DownloadRequest,
    x_ev_token: Optional[str] = Header(default=None),
):
    _check_auth(x_ev_token)

    fmt = (body.format or "mp3").strip().lower()
    if fmt not in _ALLOWED_FORMATS:
        fmt = "mp3"

    ffmpeg_path = _resolve_ffmpeg_binary()
    if not ffmpeg_path:
        raise HTTPException(
            status_code=503,
            detail="FFmpeg not found. Install FFmpeg or run `spotdl --download-ffmpeg`.",
        )

    temp_dir = tempfile.mkdtemp(prefix="ev_spotdl_")
    cookie_file = _resolve_cookie_file()
    yt_dlp_args_yt = _resolve_yt_dlp_args(for_youtube=True)
    yt_dlp_args_sc = _resolve_yt_dlp_args(for_youtube=False)
    logger.info(
        "Download request: title=%r artist=%r cookies=%s yt_dlp_args=%r",
        body.title,
        body.artist,
        cookie_file or "none",
        yt_dlp_args_yt,
    )

    try:
        song = await asyncio.to_thread(_build_song_for_download, body)

        base_settings: Dict[str, Any] = {
            "lyrics_providers": ["synced", "musixmatch", "azlyrics"] if body.includeLyrics else [],
            "format": fmt,
            "bitrate": "auto",
            "output": os.path.join(temp_dir, "{artists} - {title}.{output-ext}"),
            "ffmpeg": ffmpeg_path,
            "simple_tui": True,
            "overwrite": "force",
            "threads": 1,
            "print_errors": True,
            "scan_for_songs": False,
            "generate_lrc": False,
            "skip_album_art": False,
            **({"cookie_file": cookie_file} if cookie_file else {}),
        }

        async def _attempt_download(
            providers: List[str],
            candidate_song: Song,
            yt_dlp_args: str,
        ) -> tuple[Song, Optional[Path], List[str]]:
            attempt_settings: Dict[str, Any] = {
                **base_settings,
                "audio_providers": providers,
                "yt_dlp_args": yt_dlp_args,
            }
            dl = Downloader(settings=attempt_settings, loop=asyncio.get_running_loop())
            dl_song, dl_path = await dl.pool_download(candidate_song)
            errs = list(getattr(dl, "errors", None) or [])
            return dl_song, dl_path, errs

        async with _download_semaphore:
            # Attempt 1: YouTube Music / YouTube with fallback player clients & optional cookies
            downloaded_song, file_path, yt_errors = await _attempt_download(
                ["youtube-music", "youtube"],
                song,
                yt_dlp_args_yt,
            )

            sc_errors: List[str] = []
            # Attempt 2: Explicit SoundCloud fallback when YouTube Music fails
            if file_path is None or not Path(file_path).exists():
                yt_reason = yt_errors[-1] if yt_errors else "unknown YouTube Music error"
                logger.warning(
                    "YouTube Music download failed for %r (%s); retrying via SoundCloud fallback...",
                    song.name,
                    yt_reason,
                )
                sc_song = Song.from_dict({**song.json, "download_url": None})
                try:
                    downloaded_song, file_path, sc_errors = await _attempt_download(
                        ["soundcloud"],
                        sc_song,
                        yt_dlp_args_sc,
                    )
                except Exception as sc_exc:
                    logger.warning("SoundCloud fallback raised for %r: %s", song.name, sc_exc)
                    sc_errors = [str(sc_exc)]

        if file_path is None or not Path(file_path).exists():
            parts = []
            if yt_errors:
                parts.append(f"YouTube Music: {yt_errors[-1]}")
            if sc_errors:
                parts.append(f"SoundCloud: {sc_errors[-1]}")
            detail = " | ".join(parts) if parts else f"Could not download '{song.name}'."
            logger.error("All audio providers failed for %r: %s", song.name, detail)
            raise HTTPException(status_code=502, detail=detail)

        resolved_path = Path(file_path)
        meta_payload = _serialize_song(
            downloaded_song,
            source="spotify" if (downloaded_song.url and "spotify" in downloaded_song.url) else "ytmusic",
        )
        if downloaded_song.lyrics:
            meta_payload["lyrics"] = downloaded_song.lyrics
            meta_payload["lyricsSynced"] = bool(_LRC_TIME_RE.search(downloaded_song.lyrics))
        meta_payload["format"] = resolved_path.suffix.lstrip(".").upper() or fmt.upper()
        meta_payload["fileName"] = resolved_path.name

        encoded_meta = base64.urlsafe_b64encode(
            json.dumps(meta_payload, ensure_ascii=False).encode("utf-8")
        ).decode("ascii")

        mime_map = {
            "mp3": "audio/mpeg",
            "m4a": "audio/mp4",
            "flac": "audio/flac",
            "ogg": "audio/ogg",
            "opus": "audio/opus",
            "wav": "audio/wav",
        }
        media_type = mime_map.get(resolved_path.suffix.lstrip(".").lower(), "application/octet-stream")

        return FileResponse(
            path=str(resolved_path),
            media_type=media_type,
            filename=resolved_path.name,
            headers={"X-EchoVault-Track": encoded_meta},
            background=BackgroundTask(_cleanup_dir, temp_dir),
        )
    except HTTPException:
        _cleanup_dir(temp_dir)
        raise
    except Exception as exc:
        _cleanup_dir(temp_dir)
        logger.exception("Download failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"Download failed: {exc}") from exc


@app.post("/artwork")
def fetch_artwork(body: ArtworkRequest, x_ev_token: Optional[str] = Header(default=None)):
    _check_auth(x_ev_token)
    title = (body.title or "").strip()
    artist = (body.artist or "").strip()
    if not title:
        return {"artwork": [], "images": []}

    try:
        sp = _ensure_spotify()
        q = f"{title} {artist}".strip()
        raw = sp.search(q, type="track", limit=6)
        items = (raw or {}).get("tracks", {}).get("items", []) or []
    except Exception as exc:
        logger.debug("SpotipyFree artwork lookup failed: %s", exc)
        return {"artwork": [], "images": []}

    artwork: List[Dict[str, Any]] = []
    seen = set()
    for item in items:
        album = item.get("album") or {}
        imgs = album.get("images") or []
        if not imgs:
            continue
        largest = max(imgs, key=lambda i: (i.get("width") or 0) * (i.get("height") or 0))
        smallest_ok = min(
            [i for i in imgs if (i.get("width") or 0) >= 240] or [largest],
            key=lambda i: (i.get("width") or 0) * (i.get("height") or 0),
        )
        full_url = largest.get("url")
        if not full_url or full_url in seen:
            continue
        seen.add(full_url)
        artists = [a.get("name", "") for a in (item.get("artists") or []) if a.get("name")]
        artwork.append(
            {
                "id": f"spotdl_art_{item.get('id') or len(artwork)}",
                "url": full_url,
                "thumbUrl": smallest_ok.get("url") or full_url,
                "trackName": item.get("name") or "",
                "artistName": ", ".join(artists),
                "albumName": album.get("name") or "",
                "width": largest.get("width") or 640,
                "height": largest.get("height") or 640,
            }
        )
        if len(artwork) >= 6:
            break

    return {"artwork": artwork, "images": []}


@app.post("/lyrics")
def fetch_lyrics(body: LyricsRequest, x_ev_token: Optional[str] = Header(default=None)):
    _check_auth(x_ev_token)
    title = (body.title or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="Track title is required.")
    artists = [p.strip() for p in re.split(r"\s*[,&;/]\s*", body.artist or "") if p.strip()]
    if not artists:
        artists = [""]

    found = _fetch_spotdl_lyrics(title, artists, body.album or "", body.duration)
    if not found:
        return {"found": False}
    return {"found": True, **found}


def main() -> None:
    # Bind to 0.0.0.0 when running on a PaaS host like Render (which sets PORT),
    # or 127.0.0.1 when spawned locally as a subprocess by EchoVault's Express server.
    port_env = (os.environ.get("EV_BRIDGE_PORT") or os.environ.get("PORT") or "0").strip()
    requested_port = int(port_env) if port_env.isdigit() else 0
    default_host = "0.0.0.0" if os.environ.get("PORT") else "127.0.0.1"
    bind_host = (os.environ.get("EV_BRIDGE_HOST") or default_host).strip()

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((bind_host, requested_port))
    sock.listen(64)
    port = sock.getsockname()[1]

    config = uvicorn.Config(
        app=app,
        host=bind_host,
        port=port,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)

    # Announce readiness once socket is bound and server loop starts.
    orig_startup = server.startup

    async def _startup_with_banner(sockets=None):
        await orig_startup(sockets=sockets)
        banner = json.dumps({"host": bind_host, "port": port, "pid": os.getpid(), "version": SPOTDL_VERSION})
        _REAL_STDOUT.write(f"__EV_BRIDGE_READY__ {banner}\n")
        _REAL_STDOUT.flush()

    server.startup = _startup_with_banner  # type: ignore[method-assign]
    server.run(sockets=[sock])


if __name__ == "__main__":
    main()
