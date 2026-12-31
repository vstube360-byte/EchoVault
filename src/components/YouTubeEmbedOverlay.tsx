import React, { useEffect, useRef } from 'react';
import { ExternalLink, X } from 'lucide-react';
import {
  loadYouTubeIframeAPI,
  registerYouTubePlayer,
  setYouTubeStateSnapshot,
  type YTPlayerInstance,
  type YouTubePlayerCallbacks,
} from '../utils/youtubePlayer';

interface YouTubeEmbedOverlayProps {
  videoId: string | null;
  title: string;
  musicUrl?: string;
  autoplay: boolean;
  callbacks: YouTubePlayerCallbacks;
  onClose: () => void;
}

/**
 * Compact visible official YouTube IFrame player (200x200px minimum required by YouTube)
 * anchored cleanly in the bottom-right corner above the player bar only while a
 * YouTube Music track is active. Never covers the Right Sidebar artwork and unmounts
 * completely when closed or when playing local library audio.
 */
export const YouTubeEmbedOverlay: React.FC<YouTubeEmbedOverlayProps> = ({
  videoId,
  title,
  musicUrl,
  autoplay,
  callbacks,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const autoplayRef = useRef(autoplay);
  autoplayRef.current = autoplay;

  useEffect(() => {
    if (!videoId) {
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      loadedVideoIdRef.current = null;
      registerYouTubePlayer(null);
      return;
    }

    let cancelled = false;

    const mountOrLoad = async () => {
      try {
        const YT = await loadYouTubeIframeAPI();
        if (cancelled || !containerRef.current) return;

        if (playerRef.current) {
          if (loadedVideoIdRef.current !== videoId) {
            loadedVideoIdRef.current = videoId;
            if (autoplayRef.current) {
              playerRef.current.loadVideoById(videoId);
            } else {
              playerRef.current.cueVideoById(videoId);
            }
          }
          return;
        }

        const mountNode = document.createElement('div');
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(mountNode);
        loadedVideoIdRef.current = videoId;

        const player = new YT.Player(mountNode, {
          width: 200,
          height: 200,
          videoId,
          playerVars: {
            autoplay: autoplayRef.current ? 1 : 0,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) {
                try {
                  event.target.destroy();
                } catch {
                  // Ignore
                }
                return;
              }
              playerRef.current = event.target;
              registerYouTubePlayer(event.target);
              const d = event.target.getDuration?.();
              if (Number.isFinite(d) && d > 0) {
                callbacksRef.current.onDuration?.(d);
              }
              if (autoplayRef.current) {
                event.target.playVideo();
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              const d = event.target.getDuration?.();
              if (Number.isFinite(d) && d > 0) {
                callbacksRef.current.onDuration?.(d);
              }
              const t = event.target.getCurrentTime?.();
              // 1 = PLAYING, 2 = PAUSED, 0 = ENDED
              if (event.data === 1) {
                setYouTubeStateSnapshot(true, Number.isFinite(t) ? t : undefined);
                callbacksRef.current.onPlaying?.();
              } else if (event.data === 2) {
                setYouTubeStateSnapshot(false, Number.isFinite(t) ? t : undefined);
                callbacksRef.current.onPaused?.();
              } else if (event.data === 0) {
                setYouTubeStateSnapshot(false, 0);
                callbacksRef.current.onEnded?.();
              }
            },
            onError: (event) => {
              if (cancelled) return;
              setYouTubeStateSnapshot(false);
              callbacksRef.current.onError?.(event.data);
            },
          },
        });

        playerRef.current = player;
      } catch {
        if (!cancelled) {
          callbacksRef.current.onError?.(-1);
        }
      }
    };

    void mountOrLoad();

    return () => {
      cancelled = true;
    };
  }, [videoId]);

  useEffect(() => {
    return () => {
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      loadedVideoIdRef.current = null;
      registerYouTubePlayer(null);
    };
  }, []);

  if (!videoId) return null;

  return (
    <div
      role="region"
      aria-label={`YouTube Music player: ${title}`}
      className="fixed bottom-[96px] right-4 z-40 w-[200px] overflow-hidden rounded-xl border border-ev-border bg-ev-elevated/95 shadow-2xl backdrop-blur-md"
    >
      <div className="flex h-7 items-center justify-between gap-1 border-b border-ev-border px-2">
        <span className="truncate text-[10.5px] font-semibold text-ev-text" title={title}>
          {title || 'YouTube Music'}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {musicUrl && (
            <a
              href={musicUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in YouTube Music"
              aria-label="Open in YouTube Music"
              className="flex h-5 w-5 items-center justify-center rounded text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-accent"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close YouTube player"
            aria-label="Close YouTube player"
            className="flex h-5 w-5 items-center justify-center rounded text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
      <div ref={containerRef} className="h-[200px] w-[200px] bg-black" />
    </div>
  );
};
