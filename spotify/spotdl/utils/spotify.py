"""
Module for interacting with Spotify API.
To use this module, you must have a Spotify API key and Spotify API secret.

```python
import spotdl.utils.spotify
spotify.Spotify.init(client_id, client_secret)
```
"""

import json
import logging
import threading
from typing import Any, Dict, Optional

import requests
import spotapi  # type: ignore
from spotipy import Spotify
from spotipy.cache_handler import CacheFileHandler, MemoryCacheHandler
from spotipy.oauth2 import SpotifyClientCredentials, SpotifyOAuth
from SpotipyFree import Spotify as FreeSpotify
from SpotipyFree.Formatter import SpotifyFormatter

from spotdl.utils.config import get_cache_path, get_spotify_cache_path

__all__ = [
    "SpotifyError",
    "SpotifyClient",
    "save_spotify_cache",
]

logger = logging.getLogger(__name__)

OFFICIAL_API_ONLY_OPTIONS = {
    "auth_token": "--auth-token",
    "user_auth": "--user-auth",
    "use_cache_file": "--use-cache-file",
}


class SpotifyError(Exception):
    """
    Base class for all exceptions related to SpotifyClient.
    """


class _OfficialSpotifyClient(Spotify):
    """
    Spotipy-backed Spotify client used when the official API is requested.
    """

    cache: Dict[str, Optional[Dict]] = {}

    @classmethod
    def init(
        cls,
        client_id: str,
        client_secret: str,
        user_auth: bool = False,
        no_cache: bool = False,
        headless: bool = False,
        max_retries: int = 3,
        use_cache_file: bool = False,
        auth_token: Optional[str] = None,
        cache_path: Optional[str] = None,
    ) -> "_OfficialSpotifyClient":
        """
        Initializes the official SpotifyClient implementation.
        """

        credential_manager = None

        cache_handler = (
            CacheFileHandler(cache_path or get_cache_path())
            if not no_cache
            else MemoryCacheHandler()
        )
        if user_auth:
            credential_manager = SpotifyOAuth(
                client_id=client_id,
                client_secret=client_secret,
                redirect_uri="http://127.0.0.1:9900/",
                scope="user-library-read,user-follow-read,playlist-read-private",
                cache_handler=cache_handler,
                open_browser=not headless,
            )
        else:
            credential_manager = SpotifyClientCredentials(
                client_id=client_id,
                client_secret=client_secret,
                cache_handler=cache_handler,
            )

        if auth_token is not None:
            credential_manager = None

        client = cls(
            auth=auth_token,
            auth_manager=credential_manager,
            status_forcelist=(429, 500, 502, 503, 504, 404),
        )
        client.user_auth = user_auth
        client.no_cache = no_cache
        client.max_retries = max_retries
        client.use_cache_file = use_cache_file

        cache_file_loc = get_spotify_cache_path()
        if use_cache_file and cache_file_loc.exists():
            with open(cache_file_loc, "r", encoding="utf-8") as cache_file:
                client.cache = json.load(cache_file)
        elif use_cache_file:
            with open(cache_file_loc, "w", encoding="utf-8") as cache_file:
                json.dump(client.cache, cache_file)

        return client

    def _get(self, url, args=None, payload=None, **kwargs):
        """
        Overrides the get method of the SpotifyClient.
        Allows us to cache requests.
        """

        use_cache = not self.no_cache  # type: ignore # pylint: disable=E1101

        if args:
            kwargs.update(args)

        cache_key = None
        if use_cache:
            key_obj = dict(kwargs)
            key_obj["url"] = url
            key_obj["data"] = json.dumps(payload)
            cache_key = json.dumps(key_obj)
            if cache_key is None:
                cache_key = url
            if self.cache.get(cache_key) is not None:
                return self.cache[cache_key]

        response = None
        retries = self.max_retries  # type: ignore # pylint: disable=E1101
        while response is None:
            try:
                response = self._internal_call("GET", url, payload, kwargs)
            except (requests.exceptions.Timeout, requests.ConnectionError) as exc:
                retries -= 1
                if retries <= 0:
                    raise exc

        if use_cache and cache_key is not None:
            self.cache[cache_key] = response

        return response


def _init_official_spotify_client(**kwargs) -> _OfficialSpotifyClient:
    """
    Initialize the official Spotipy client.
    """

    return _OfficialSpotifyClient.init(**kwargs)


class _CachedFreeSpotify(FreeSpotify):
    """
    SpotipyFree wrapper that reuses a single spotapi.Song client so Spotify's
    web player tokens and GraphQL query hashes are fetched once per session
    instead of on every search/track call.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._song_client: Optional[Any] = None
        self._song_lock = threading.Lock()

    def _get_song_client(self) -> Any:
        if self._song_client is None:
            client = spotapi.client.TLSClient("chrome120", "", auto_retries=3)
            self._song_client = spotapi.Song(client=client)
        return self._song_client

    def _share_warm_base(self, target_base: Any) -> None:
        warm = self._get_song_client().base
        for attr in (
            "js_pack",
            "client_version",
            "access_token",
            "access_token_expires_at_ms",
            "client_token",
            "client_id",
            "device_id",
            "raw_hashes",
        ):
            val = getattr(warm, attr)
            if val is not spotapi.client._Undefined:
                setattr(target_base, attr, val)

    def _sync_warm_base(self, source_base: Any) -> None:
        warm = self._get_song_client().base
        for attr in (
            "js_pack",
            "client_version",
            "access_token",
            "access_token_expires_at_ms",
            "client_token",
            "client_id",
            "device_id",
            "raw_hashes",
        ):
            val = getattr(source_base, attr)
            if val is not spotapi.client._Undefined:
                setattr(warm, attr, val)

    def search(self, query, type="track", limit=20, *args, **kwargs):
        if type != "track":
            return super().search(query, type=type, *args, **kwargs)

        with self._song_lock:
            resp = self._get_song_client().query_songs(query, limit=limit or 20)

        results = resp["data"]["searchV2"]["tracksV2"]["items"]
        tracks = []
        for res in results:
            res = res["item"]["data"]
            if res.get("__typename") != "Track":
                continue
            formatted_artists = SpotifyFormatter.formatArtists(res["artists"]["items"])
            meta = SpotifyFormatter.formatTrack(res, formatted_artists)
            if self.getIsrc:
                meta["external_ids"] = {"isrc": self._getIsrc(meta["track_id"])}
            tracks.append(meta)

        return {"tracks": SpotifyFormatter.addChunkInfo(tracks)}

    def track(self, trackId, *args, **kwargs):
        if self.isUrl(trackId):
            trackId = self.urlToId(trackId)

        with self._song_lock:
            raw_track = self._get_song_client().get_track_info(trackId)["data"][
                "trackUnion"
            ]

        try:
            artists = list(raw_track["firstArtist"]["items"])
            artists.extend(raw_track["otherArtists"]["items"])
        except Exception:
            artists = ["Not Found"]

        formatted_artists = SpotifyFormatter.formatArtists(artists)
        meta = SpotifyFormatter.formatTrack(raw_track, formatted_artists)
        if self.getIsrc:
            meta["external_ids"] = {"isrc": self._getIsrc(meta["track_id"])}
        return meta

    def artist(self, artistId, *args, **kwargs):
        if self.isUrl(artistId):
            artistId = self.urlToId(artistId)

        with self._song_lock:
            artist_api = spotapi.Artist(client=self._get_song_client().base.client)
            self._share_warm_base(artist_api.base)
            raw_artist = artist_api.get_artist(artistId)["data"]["artistUnion"]
            self._sync_warm_base(artist_api.base)

        return SpotifyFormatter.formatArtist(raw_artist)

    def album(self, albumId, *args, **kwargs):
        if self.isUrl(albumId):
            albumId = self.urlToId(albumId)

        with self._song_lock:
            album_api = spotapi.PublicAlbum(
                albumId, client=self._get_song_client().base.client
            )
            self._share_warm_base(album_api.base)
            raw_album = album_api.get_album_info()["data"]["albumUnion"]
            self._sync_warm_base(album_api.base)

        artists = SpotifyFormatter.formatArtists(raw_album["artists"]["items"])
        tracks = SpotifyFormatter.formatTracks(raw_album["tracksV2"]["items"])
        return SpotifyFormatter.formatAlbum(raw_album, artists, tracks)


def _init_free_spotify_client(**kwargs) -> Any:
    """
    Initialize the default SpotipyFree client.
    """

    return _CachedFreeSpotify(**kwargs)


class SpotifyClient:
    """
    Runtime-selected Spotify client facade.
    """

    _instance: Optional[Any] = None
    _use_official_api = False

    def __new__(cls):
        """
        Return the initialized Spotify client implementation.
        """

        if cls._instance is None:
            raise SpotifyError(
                "Spotify client not created. Call SpotifyClient.init"
                "("
                "client_id, client_secret, user_auth=False, no_cache=False, "
                "headless=False, max_retries=3, use_cache_file=False, "
                "use_official_api=False, auth_token=None, cache_path=None"
                ") first."
            )

        return cls._instance

    def __getattr__(self, name: str) -> Any:
        """
        The selected backend provides Spotify API methods at runtime.
        """

        raise AttributeError(name)

    @classmethod
    def is_using_official_api(cls) -> bool:
        """
        Returns whether the active client uses the official Spotify Web API.
        """

        return cls._use_official_api

    @classmethod
    def init(
        cls,
        client_id: str,
        client_secret: str,
        user_auth: bool = False,
        no_cache: bool = False,
        headless: bool = False,
        max_retries: int = 3,
        use_cache_file: bool = False,
        use_official_api: bool = False,
        auth_token: Optional[str] = None,
        cache_path: Optional[str] = None,
    ) -> Any:
        """
        Initializes the selected SpotifyClient implementation.
        """

        if cls._instance is not None:
            raise SpotifyError("A spotify client has already been initialized")

        kwargs = {
            "client_id": client_id,
            "client_secret": client_secret,
            "user_auth": user_auth,
            "no_cache": no_cache,
            "headless": headless,
            "max_retries": max_retries,
            "use_cache_file": use_cache_file,
            "auth_token": auth_token,
            "cache_path": cache_path,
        }

        official_only_options = [
            option for key, option in OFFICIAL_API_ONLY_OPTIONS.items() if kwargs[key]
        ]
        if official_only_options and not use_official_api:
            logger.info(
                "Using the official Spotify Web API because %s %s requested.",
                ", ".join(official_only_options),
                "was" if len(official_only_options) == 1 else "were",
            )
            use_official_api = True

        if use_official_api:
            cls._instance = _init_official_spotify_client(**kwargs)
        else:
            cls._instance = _init_free_spotify_client(**kwargs)

        cls._use_official_api = use_official_api

        return cls._instance


def save_spotify_cache(cache: Dict[str, Optional[Dict]]):
    """
    Saves the Spotify cache to a file when the official API client is active.

    ### Arguments
    - cache: The cache to save.
    """

    if not SpotifyClient.is_using_official_api():
        return

    cache_file_loc = get_spotify_cache_path()

    logger.debug("Saving Spotify cache to %s", cache_file_loc)

    cache = {
        key: value
        for key, value in cache.items()
        if value is not None and "tracks/" in key
    }

    with open(cache_file_loc, "w", encoding="utf-8") as cache_file:
        json.dump(cache, cache_file)
