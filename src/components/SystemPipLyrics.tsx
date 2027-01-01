import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { LyricRecord, RepeatMode, TrackRecord } from '../types/music';
import { DynamicArtworkPalette } from '../utils/themes';
import {
  PIP_CANVAS_HEIGHT,
  PIP_CANVAS_WIDTH,
  PipLyricsCanvasRenderer,
} from '../utils/pipLyricsRenderer';
import { getStoredShowRomanization } from './AnimatedLyricText';
import {
  copyStylesToDocument,
  SystemPipLyricsHandle,
  SystemPipMode,
  waitForVideoMetadata,
  WebkitHTMLVideoElement,
} from './pip/pipTypes';
import { DocumentPipBody } from './pip/DocumentPipBody';

export type { SystemPipMode, SystemPipLyricsHandle };

interface SystemPipLyricsProps {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  palette: DynamicArtworkPalette | null;
  isPlaying: boolean;
  duration: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onExpandFullscreen: () => void;
  onActiveChange: (active: boolean, mode: SystemPipMode) => void;
  onPipError: (message: string) => void;
}

export const SystemPipLyrics = forwardRef<SystemPipLyricsHandle, SystemPipLyricsProps>(
  (
    {
      track,
      lyric,
      audioRef,
      palette,
      isPlaying,
      duration,
      shuffle,
      repeatMode,
      onSeek,
      onTogglePlay,
      onPrev,
      onNext,
      onToggleShuffle,
      onCycleRepeat,
      onExpandFullscreen,
      onActiveChange,
      onPipError,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const videoRef = useRef<WebkitHTMLVideoElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const rendererRef = useRef<PipLyricsCanvasRenderer | null>(null);

    const [docPipWindow, setDocPipWindow] = useState<Window | null>(null);
    const [activeMode, setActiveMode] = useState<SystemPipMode>('none');

    const activeModeRef = useRef<SystemPipMode>('none');
    const programmaticVideoOpRef = useRef(false);
    const opResetTimerRef = useRef<number | null>(null);
    const pauseGuardTimerRef = useRef<number | null>(null);

    // Keep latest props in refs so the canvas render loop runs zero-allocation without restarting
    const stateRef = useRef({
      track,
      lyric,
      palette,
      isPlaying,
      duration,
      onTogglePlay,
      onActiveChange,
      onPipError,
    });
    stateRef.current = {
      track,
      lyric,
      palette,
      isPlaying,
      duration,
      onTogglePlay,
      onActiveChange,
      onPipError,
    };

    const setMode = useCallback((mode: SystemPipMode) => {
      activeModeRef.current = mode;
      setActiveMode(mode);
      stateRef.current.onActiveChange(mode !== 'none', mode);
    }, []);

    const lastFrameSigRef = useRef<string>('');
    const mediaClockRef = useRef<{ mediaTime: number; perfNow: number }>({
      mediaTime: 0,
      perfNow: 0,
    });

    const drawCanvasFrame = useCallback(
      (force = false) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        if (!rendererRef.current) {
          rendererRef.current = new PipLyricsCanvasRenderer(() => {
            lastFrameSigRef.current = '';
            drawCanvasFrame(true);
          });
        }
        const s = stateRef.current;
        const nowMs = performance.now();
        const el = audioRef.current;
        const rawTime = el?.currentTime ?? 0;
        const clock = mediaClockRef.current;
        let curTime = rawTime;
        if (Math.abs(rawTime - clock.mediaTime) > 0.0005) {
          clock.mediaTime = rawTime;
          clock.perfNow = nowMs;
        } else if (el && !el.paused && !el.ended && s.isPlaying) {
          const extraSec = Math.min(0.08, Math.max(0, (nowMs - clock.perfNow) / 1000)) * (el.playbackRate || 1);
          curTime = rawTime + extraSec;
        }
        const showRom = getStoredShowRomanization();
        // Skip redundant full-canvas repaints while paused on identical state (saves iOS CPU/battery)
        if (!force && !s.isPlaying) {
          const sig = `${s.track?.id ?? ''}|${s.lyric?.updatedAt ?? 0}|${Math.round(curTime * 20)}|${showRom ? 1 : 0}`;
          if (sig === lastFrameSigRef.current) return;
          lastFrameSigRef.current = sig;
        } else {
          lastFrameSigRef.current = '';
        }

        rendererRef.current.render(ctx, {
          track: s.track,
          lyric: s.lyric,
          palette: s.palette,
          currentTime: curTime,
          duration: s.duration || s.track?.duration || 0,
          isPlaying: s.isPlaying,
          showRomanization: showRom,
          nowMs,
        });
      },
      [audioRef]
    );

    // Drive the live video canvas while Video PiP is open.
    useEffect(() => {
      if (activeMode !== 'video') return;

      let rafId = 0;
      let timerId: number | null = null;
      let lastDraw = 0;
      let stopped = false;

      const clearTimers = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      };

      const startLoop = () => {
        clearTimers();
        if (stopped) return;

        if (document.hidden) {
          drawCanvasFrame(true);
          timerId = window.setInterval(() => {
            if (!stopped) drawCanvasFrame();
          }, 500);
        } else {
          const tick = (now: number) => {
            if (stopped) return;
            const intervalMs = stateRef.current.isPlaying ? 16 : 180;
            if (now - lastDraw >= intervalMs) {
              lastDraw = now;
              drawCanvasFrame();
            }
            rafId = window.requestAnimationFrame(tick);
          };
          rafId = window.requestAnimationFrame(tick);
        }
      };

      const onVisibilityChange = () => startLoop();
      document.addEventListener('visibilitychange', onVisibilityChange);
      startLoop();

      return () => {
        stopped = true;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        clearTimers();
      };
    }, [activeMode, drawCanvasFrame]);

    // Mirror play/pause gently on the PiP <video> so the OS floating window shows matching state
    useEffect(() => {
      if (activeMode !== 'video') return;
      const video = videoRef.current;
      if (!video) return;

      if (opResetTimerRef.current !== null) {
        window.clearTimeout(opResetTimerRef.current);
        opResetTimerRef.current = null;
      }

      const scheduleOpReset = () => {
        if (opResetTimerRef.current !== null) {
          window.clearTimeout(opResetTimerRef.current);
        }
        opResetTimerRef.current = window.setTimeout(() => {
          opResetTimerRef.current = null;
          programmaticVideoOpRef.current = false;
        }, 80);
      };

      if (isPlaying && video.paused) {
        programmaticVideoOpRef.current = true;
        video
          .play()
          .catch(() => {})
          .finally(scheduleOpReset);
      } else if (!isPlaying && !video.paused) {
        programmaticVideoOpRef.current = true;
        video.pause();
        scheduleOpReset();
      }
      drawCanvasFrame(true);

      return () => {
        if (opResetTimerRef.current !== null) {
          window.clearTimeout(opResetTimerRef.current);
          opResetTimerRef.current = null;
        }
      };
    }, [activeMode, isPlaying, drawCanvasFrame]);

    // Immediately repaint frame on track / lyric change during Video PiP
    useEffect(() => {
      if (activeMode === 'video') {
        drawCanvasFrame(true);
      }
    }, [activeMode, track?.id, track?.artworkUrl, lyric, palette, drawCanvasFrame]);

    const closePip = useCallback(() => {
      if (pauseGuardTimerRef.current !== null) {
        window.clearTimeout(pauseGuardTimerRef.current);
        pauseGuardTimerRef.current = null;
      }

      if (activeModeRef.current === 'document') {
        try {
          window.documentPictureInPicture?.window?.close();
        } catch {
          // Ignore close errors
        }
        setDocPipWindow(null);
        setMode('none');
        return;
      }

      if (activeModeRef.current === 'video') {
        const video = videoRef.current;
        try {
          if (video?.webkitPresentationMode === 'picture-in-picture') {
            video.webkitSetPresentationMode?.('inline');
          } else if (document.pictureInPictureElement) {
            void document.exitPictureInPicture();
          }
        } catch {
          // Ignore exit errors
        }
        setMode('none');
      }
    }, [setMode]);

    const openPip = useCallback(async (): Promise<boolean> => {
      // 1. Desktop Document Picture-in-Picture
      const docPip = window.documentPictureInPicture;
      if (docPip && typeof docPip.requestWindow === 'function') {
        try {
          if (docPip.window) {
            docPip.window.focus();
            setDocPipWindow(docPip.window);
            setMode('document');
            return true;
          }
          const win = await docPip.requestWindow({
            width: 440,
            height: 340,
          });
          copyStylesToDocument(win.document);
          win.addEventListener(
            'pagehide',
            () => {
              setDocPipWindow(null);
              if (activeModeRef.current === 'document') {
                setMode('none');
              }
            },
            { once: true }
          );
          setDocPipWindow(win);
          setMode('document');
          return true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn('Document PiP unavailable, trying Video PiP:', msg);
        }
      }

      // 2. Native Video Picture-in-Picture (iPadOS Safari, PWA, iOS, macOS, etc.)
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video) {
        stateRef.current.onPipError('Picture-in-Picture is not ready yet.');
        return false;
      }

      try {
        // Ensure web fonts (Outfit / Plus Jakarta Sans) are ready before drawing first iOS PiP frame
        if (document.fonts?.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolve) => window.setTimeout(resolve, 180)),
          ]);
        }
        drawCanvasFrame(true);

        const captureFn = canvas.captureStream;
        if (typeof captureFn !== 'function') {
          stateRef.current.onPipError(
            'Live canvas streaming for Picture-in-Picture is not supported in this browser.'
          );
          return false;
        }

        if (!streamRef.current) {
          const stream = canvas.captureStream(30);
          streamRef.current = stream;
          video.srcObject = stream;
        }

        video.muted = true;
        video.playsInline = true;

        if (video.paused) {
          await video.play();
        }
        if (video.readyState < 1) {
          await waitForVideoMetadata(video, 800);
        }

        const supportsWebkitPip =
          typeof video.webkitSupportsPresentationMode === 'function' &&
          video.webkitSupportsPresentationMode('picture-in-picture') &&
          typeof video.webkitSetPresentationMode === 'function';
        const supportsStandardPip =
          Boolean(document.pictureInPictureEnabled) &&
          typeof video.requestPictureInPicture === 'function';

        if (!supportsWebkitPip && !supportsStandardPip) {
          stateRef.current.onPipError(
            'Your browser does not support system Picture-in-Picture here. Open in Safari on iPad or Chrome on desktop for always-on-top PiP.'
          );
          return false;
        }

        if (supportsWebkitPip) {
          video.webkitSetPresentationMode!('picture-in-picture');
          setMode('video');
          return true;
        }

        await video.requestPictureInPicture();
        setMode('video');
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to start Picture-in-Picture.';
        if (/notallowed|security|gesture|policy/i.test(message)) {
          stateRef.current.onPipError(
            'System Picture-in-Picture was blocked inside this preview frame. Open the app in its own Safari or browser tab to float on top of every app.'
          );
        } else {
          stateRef.current.onPipError(`Could not open Picture-in-Picture: ${message}`);
        }
        return false;
      }
    }, [drawCanvasFrame, setMode]);

    const togglePip = useCallback(async (): Promise<boolean> => {
      if (activeModeRef.current !== 'none') {
        closePip();
        return false;
      }
      return openPip();
    }, [closePip, openPip]);

    useImperativeHandle(ref, () => ({ togglePip, openPip, closePip }), [
      togglePip,
      openPip,
      closePip,
    ]);

    // Listen to native OS PiP exit / play / pause events
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      const onEnterPip = () => {
        setMode('video');
      };

      const onLeavePip = () => {
        if (pauseGuardTimerRef.current !== null) {
          window.clearTimeout(pauseGuardTimerRef.current);
          pauseGuardTimerRef.current = null;
        }
        if (activeModeRef.current === 'video') {
          setMode('none');
        }
      };

      const onWebkitModeChange = () => {
        const mode = video.webkitPresentationMode;
        if (mode === 'picture-in-picture') {
          setMode('video');
        } else if (activeModeRef.current === 'video') {
          onLeavePip();
        }
      };

      const onVideoPlay = () => {
        if (programmaticVideoOpRef.current || activeModeRef.current !== 'video') return;
        if (!stateRef.current.isPlaying) {
          stateRef.current.onTogglePlay();
        }
      };

      const onVideoPause = () => {
        if (programmaticVideoOpRef.current || activeModeRef.current !== 'video') return;
        if (pauseGuardTimerRef.current !== null) {
          window.clearTimeout(pauseGuardTimerRef.current);
        }
        pauseGuardTimerRef.current = window.setTimeout(() => {
          pauseGuardTimerRef.current = null;
          if (activeModeRef.current === 'video' && stateRef.current.isPlaying) {
            stateRef.current.onTogglePlay();
          }
        }, 140);
      };

      video.addEventListener('enterpictureinpicture', onEnterPip);
      video.addEventListener('leavepictureinpicture', onLeavePip);
      video.addEventListener('webkitpresentationmodechanged', onWebkitModeChange);
      video.addEventListener('play', onVideoPlay);
      video.addEventListener('pause', onVideoPause);

      return () => {
        video.removeEventListener('enterpictureinpicture', onEnterPip);
        video.removeEventListener('leavepictureinpicture', onLeavePip);
        video.removeEventListener('webkitpresentationmodechanged', onWebkitModeChange);
        video.removeEventListener('play', onVideoPlay);
        video.removeEventListener('pause', onVideoPause);
      };
    }, [setMode]);

    // Cleanup MediaStream tracks on unmount
    useEffect(() => {
      return () => {
        if (pauseGuardTimerRef.current !== null) {
          window.clearTimeout(pauseGuardTimerRef.current);
          pauseGuardTimerRef.current = null;
        }
        if (opResetTimerRef.current !== null) {
          window.clearTimeout(opResetTimerRef.current);
          opResetTimerRef.current = null;
        }
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        try {
          window.documentPictureInPicture?.window?.close();
        } catch {
          // Ignore close errors
        }
      };
    }, []);

    return (
      <>
        <canvas
          ref={canvasRef}
          width={PIP_CANVAS_WIDTH}
          height={PIP_CANVAS_HEIGHT}
          aria-hidden="true"
          className="pointer-events-none fixed left-[-9999px] top-0 h-[540px] w-[960px] opacity-0"
        />

        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-hidden="true"
          className="pointer-events-none fixed bottom-0 left-0 h-[1px] w-[1px] opacity-0"
        />

        {docPipWindow &&
          createPortal(
            <DocumentPipBody
              track={track}
              lyric={lyric}
              audioRef={audioRef}
              isPlaying={isPlaying}
              duration={duration}
              shuffle={shuffle}
              repeatMode={repeatMode}
              onSeek={onSeek}
              onTogglePlay={onTogglePlay}
              onPrev={onPrev}
              onNext={onNext}
              onToggleShuffle={onToggleShuffle}
              onCycleRepeat={onCycleRepeat}
              onExpandFullscreen={() => {
                window.focus();
                onExpandFullscreen();
              }}
            />,
            docPipWindow.document.body
          )}
      </>
    );
  }
);
