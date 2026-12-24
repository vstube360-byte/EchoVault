import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Languages,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { LyricRecord, TrackRecord } from '../types/music';
import { formatTime } from '../utils/audioMetadata';
import { usePlaybackTime } from '../utils/backgroundStore';
import { ensureStructuredLyricRecord } from '../utils/lyricsParser';
import { DynamicArtworkPalette } from '../utils/themes';
import {
  PIP_CANVAS_HEIGHT,
  PIP_CANVAS_WIDTH,
  PipLyricsCanvasRenderer,
} from '../utils/pipLyricsRenderer';
import { ArtworkTile } from './ArtworkTile';
import {
  AnimatedWordTrack,
  buildLineRomanizationMaps,
  DEFAULT_LYRIC_LEAD_SEC,
  getStoredShowRomanization,
  resolveActiveLyricState,
  setStoredShowRomanization,
  useLiveLyricTime,
} from './AnimatedLyricText';

interface WebkitHTMLVideoElement extends HTMLVideoElement {
  webkitPresentationMode?: 'inline' | 'picture-in-picture' | 'fullscreen';
  webkitSupportsPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => boolean;
  webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
}

interface DocumentPictureInPictureApi {
  window: Window | null;
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }) => Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

export type SystemPipMode = 'none' | 'document' | 'video';

export interface SystemPipLyricsHandle {
  togglePip: () => Promise<boolean>;
  openPip: () => Promise<boolean>;
  closePip: () => void;
}

interface SystemPipLyricsProps {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  palette: DynamicArtworkPalette | null;
  isPlaying: boolean;
  duration: number;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExpandFullscreen: () => void;
  onActiveChange: (active: boolean, mode: SystemPipMode) => void;
  onPipError: (message: string) => void;
}

function copyStylesToDocument(targetDoc: Document) {
  // Mirror theme attribute and CSS variables
  const theme = document.documentElement.getAttribute('data-theme');
  if (theme) {
    targetDoc.documentElement.setAttribute('data-theme', theme);
  }
  targetDoc.documentElement.style.cssText = document.documentElement.style.cssText;

  // Copy all linked stylesheets and inline style tags so Tailwind & custom lyric CSS match 1:1
  const nodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
  nodes.forEach((node) => {
    try {
      targetDoc.head.appendChild(node.cloneNode(true));
    } catch {
      // Ignore individual cross-origin clone issues
    }
  });

  // Ensure crisp dark full-bleed canvas inside the OS floating window
  targetDoc.body.style.margin = '0';
  targetDoc.body.style.padding = '0';
  targetDoc.body.style.overflow = 'hidden';
  targetDoc.body.style.background = '#090A0D';
  targetDoc.body.style.color = '#FFFFFF';
  targetDoc.body.style.height = '100vh';
  targetDoc.body.style.width = '100vw';
}

interface DocumentPipBodyProps {
  track: TrackRecord | null;
  lyric: LyricRecord | null;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  duration: number;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExpandFullscreen: () => void;
}

const DocumentPipBody: React.FC<DocumentPipBodyProps> = ({
  track,
  lyric,
  audioRef,
  isPlaying,
  duration,
  onSeek,
  onTogglePlay,
  onPrev,
  onNext,
  onExpandFullscreen,
}) => {
  const storeTime = usePlaybackTime();
  const structuredLyric = useMemo(
    () => (lyric ? ensureStructuredLyricRecord(lyric) : null),
    [lyric]
  );
  const { hasOtherLanguageLyrics, romanizedWordsMap, bgRomanizedWordsMap } = useMemo(
    () => buildLineRomanizationMaps(structuredLyric),
    [structuredLyric]
  );
  const [showRomanization, setShowRomanization] = useState<boolean>(() =>
    getStoredShowRomanization()
  );

  const liveBaseTime = useLiveLyricTime(
    audioRef,
    isPlaying,
    structuredLyric?.syncMode,
    track?.id
  );
  const effectiveTime = structuredLyric
    ? liveBaseTime + DEFAULT_LYRIC_LEAD_SEC - structuredLyric.offsetMs / 1000
    : liveBaseTime;

  const {
    activeLineIndex,
    activeLine,
    prevLine,
    nextLine,
    isInterlude,
    interludeProgress,
    lineProgress,
    isMainTrackActive,
    isBgTrackActive,
  } = useMemo(
    () => resolveActiveLyricState(structuredLyric, effectiveTime),
    [structuredLyric, effectiveTime]
  );

  const prevIdxRef = useRef<number>(activeLineIndex);
  const directionRef = useRef<number>(1);
  if (activeLineIndex !== prevIdxRef.current) {
    if (activeLineIndex >= 0 && prevIdxRef.current >= 0) {
      directionRef.current = activeLineIndex > prevIdxRef.current ? 1 : -1;
    }
    prevIdxRef.current = activeLineIndex;
  }
  const slideDir = directionRef.current;

  const seekWordTo = useCallback(
    (startTime: number) => {
      const offset = structuredLyric ? structuredLyric.offsetMs / 1000 : 0;
      onSeek(Math.max(0, startTime + offset));
    },
    [onSeek, structuredLyric]
  );

  const toggleRom = () => {
    setShowRomanization((prev) => {
      const next = !prev;
      setStoredShowRomanization(next);
      return next;
    });
  };

  if (!track) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#090A0D] text-sm text-white/60">
        Select a song to start playing
      </div>
    );
  }

  const mainWords = activeLine?.words && activeLine.words.length > 0 ? activeLine.words : null;
  const bgWords =
    activeLine?.backgroundWords && activeLine.backgroundWords.length > 0
      ? activeLine.backgroundWords
      : null;
  const romWords = activeLine ? romanizedWordsMap[activeLine.id] : undefined;
  const bgRomWords = activeLine ? bgRomanizedWordsMap[activeLine.id] : undefined;
  const progressPct = duration > 0 ? Math.min(100, (storeTime / duration) * 100) : 0;

  return (
    <div className="ev-cinema-surface relative flex h-screen w-screen flex-col justify-between overflow-hidden bg-[#090A0D] text-white select-none">
      {/* Blurred album artwork backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {track.artworkUrl ? (
          <img
            src={track.artworkUrl}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-55 blur-2xl saturate-150"
          />
        ) : (
          <div
            className="h-full w-full opacity-55"
            style={{
              background: `radial-gradient(circle at 25% 20%, ${track.dominantColor || '#4B3A2A'}, #090A0D 78%)`,
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/52 via-black/42 to-black/78" />
      </div>

      {/* Top Track Header */}
      <header className="relative z-10 flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ArtworkTile
            src={track.artworkUrl}
            alt={track.title}
            dominantColor={track.dominantColor}
            iconSize="sm"
            className="h-9 w-9 shrink-0 rounded-lg shadow-md"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-white">{track.title}</div>
            <div className="truncate text-[11px] text-white/65">{track.artist}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasOtherLanguageLyrics && (
            <button
              type="button"
              onClick={toggleRom}
              aria-label="Toggle romanized lyrics"
              title="Toggle romanization"
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                showRomanization
                  ? 'bg-white/20 text-white'
                  : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Languages className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onExpandFullscreen}
            aria-label="Return to fullscreen lyrics"
            title="Expand in main window"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Center Live Animated Lyrics Stage with directional up/down glide */}
      <main className="ev-lyrics-mask relative z-10 flex flex-1 flex-col items-center justify-center overflow-hidden px-4 py-3 text-center">
        {structuredLyric && structuredLyric.lines.length > 0 ? (
          <AnimatePresence mode="wait" initial={false} custom={slideDir}>
            {isInterlude ? (
              <motion.div
                key="dpip-interlude"
                custom={slideDir}
                initial={{ opacity: 0, y: slideDir * 24, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: slideDir * -24, scale: 0.94 }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                className="flex w-full flex-col items-center justify-center gap-3"
              >
                {prevLine && (
                  <div className="w-full truncate text-xs font-medium text-white/32">
                    {prevLine.text}
                  </div>
                )}
                <div className="flex flex-col items-center gap-2.5 py-2">
                  <div className="flex items-center gap-2.5">
                    {[0, 1, 2].map((dot) => (
                      <span
                        key={dot}
                        className="ev-interlude-dot h-2.5 w-2.5 rounded-full bg-white"
                        style={{ animationDelay: `${dot * 0.2}s` }}
                      />
                    ))}
                  </div>
                  <div className="h-[2px] w-28 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full origin-left rounded-full bg-white/80"
                      style={{ transform: `scaleX(${Math.max(0.05, interludeProgress)})` }}
                    />
                  </div>
                </div>
                {nextLine && (
                  <div className="w-full truncate text-xs font-medium text-white/40">
                    {nextLine.text}
                  </div>
                )}
              </motion.div>
            ) : activeLine ? (
              <motion.div
                key={`${track.id}_dpip_${activeLine.id}_${activeLineIndex}`}
                custom={slideDir}
                initial={{ opacity: 0, y: slideDir * 30, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: slideDir * -30, scale: 0.95 }}
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="flex w-full flex-col items-center justify-center gap-2"
              >
                <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/35">
                  {prevLine ? prevLine.text : ''}
                </div>

                <div className="flex min-h-[78px] w-full flex-col items-center justify-center">
                    <div
                      className={`font-display leading-[1.24] tracking-[-0.015em] ${
                        activeLine.isBackgroundOnly
                          ? 'text-[18px] font-semibold text-white/75'
                          : 'text-[23px] font-bold text-white'
                      }`}
                    >
                      {mainWords ? (
                        <AnimatedWordTrack
                          keyPrefix={`dpip_${activeLine.id}_m`}
                          words={mainWords}
                          effectiveTime={effectiveTime}
                          trackActive={isMainTrackActive}
                          isPrimaryMain={!activeLine.isBackgroundOnly}
                          dimClass={activeLine.isBackgroundOnly ? 'text-white/48' : 'text-white/42'}
                          onWordClick={structuredLyric.syncMode !== 'plain' ? seekWordTo : undefined}
                        />
                      ) : isMainTrackActive ? (
                        <span
                          className="ev-word-fill inline"
                          style={{
                            backgroundImage: `linear-gradient(90deg, var(--ev-word-past) 0%, var(--ev-word-past) ${Math.max(
                              0,
                              Math.round(lineProgress * 100) - 24
                            )}%, var(--ev-word-lit) ${Math.round(
                              lineProgress * 100
                            )}%, var(--ev-word-dim) ${Math.min(
                              100,
                              Math.round(lineProgress * 100) + 18
                            )}%, var(--ev-word-dim) 100%)`,
                            filter: 'drop-shadow(0 0 10px var(--ev-word-glow))',
                          }}
                        >
                          {activeLine.text}
                        </span>
                      ) : (
                        <span>{activeLine.text}</span>
                      )}
                    </div>

                    {showRomanization && romWords && romWords.length > 0 && (
                      <div className="mt-1 text-[13px] font-medium text-white/65">
                        <AnimatedWordTrack
                          keyPrefix={`dpip_${activeLine.id}_mr`}
                          words={romWords}
                          effectiveTime={effectiveTime}
                          trackActive={isMainTrackActive}
                          isPrimaryMain={false}
                          dimClass="text-white/40"
                          onWordClick={seekWordTo}
                        />
                      </div>
                    )}

                    {(bgWords || activeLine.backgroundText) && (
                      <div className="font-display mt-1.5 text-[14.5px] font-medium text-white/70">
                        {bgWords ? (
                          <AnimatedWordTrack
                            keyPrefix={`dpip_${activeLine.id}_bg`}
                            words={bgWords}
                            effectiveTime={effectiveTime}
                            trackActive={isBgTrackActive}
                            isPrimaryMain={false}
                            dimClass="text-white/40"
                            onWordClick={structuredLyric.syncMode !== 'plain' ? seekWordTo : undefined}
                          />
                        ) : (
                          <span>{activeLine.backgroundText}</span>
                        )}
                      </div>
                    )}

                    {showRomanization && bgRomWords && bgRomWords.length > 0 && (
                      <div className="mt-0.5 text-[11.5px] text-white/50">
                        <AnimatedWordTrack
                          keyPrefix={`dpip_${activeLine.id}_bgr`}
                          words={bgRomWords}
                          effectiveTime={effectiveTime}
                          trackActive={isBgTrackActive}
                          isPrimaryMain={false}
                          dimClass="text-white/35"
                          onWordClick={seekWordTo}
                        />
                      </div>
                    )}
                </div>

                <div className="min-h-[16px] w-full truncate text-xs font-medium text-white/42">
                  {nextLine ? nextLine.text : ''}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <ArtworkTile
              src={track.artworkUrl}
              alt={track.title}
              dominantColor={track.dominantColor}
              iconSize="lg"
              className="h-28 w-28 rounded-2xl shadow-2xl"
            />
            <p className="text-xs text-white/60">No lyrics attached yet</p>
          </div>
        )}
      </main>

      {/* Bottom Transport Controls */}
      <footer className="relative z-10 border-t border-white/10 bg-black/26 px-3.5 pb-3 pt-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-tabular w-9 text-[10.5px] text-white/60">
            {formatTime(storeTime)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={0.1}
            value={Math.min(storeTime, duration || 1)}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            aria-label="Seek track"
            className="ev-slider h-5 flex-1"
            style={{
              backgroundImage: `linear-gradient(to right, #FFFFFF 0%, #FFFFFF ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%, rgba(255,255,255,0.22) 100%)`,
              backgroundSize: '100% 4px',
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'center',
            }}
          />
          <span className="font-mono-tabular w-9 text-right text-[10.5px] text-white/60">
            {formatTime(duration)}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#090A0D] shadow-lg transition-opacity hover:opacity-95"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next track"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white/85 transition-colors hover:bg-white/12 hover:text-white"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
        </div>
      </footer>
    </div>
  );
};

function waitForVideoMetadata(video: HTMLVideoElement, timeoutMs = 1500): Promise<void> {
  if (video.readyState >= 1) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', done);
      video.removeEventListener('canplay', done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    video.addEventListener('loadedmetadata', done, { once: true });
    video.addEventListener('canplay', done, { once: true });
  });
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
      onSeek,
      onTogglePlay,
      onPrev,
      onNext,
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

    const drawCanvasFrame = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!rendererRef.current) {
        rendererRef.current = new PipLyricsCanvasRenderer(() => {
          drawCanvasFrame();
        });
      }
      const s = stateRef.current;
      const curTime = audioRef.current?.currentTime ?? 0;
      rendererRef.current.render(ctx, {
        track: s.track,
        lyric: s.lyric,
        palette: s.palette,
        currentTime: curTime,
        duration: s.duration || s.track?.duration || 0,
        isPlaying: s.isPlaying,
        showRomanization: getStoredShowRomanization(),
        nowMs: performance.now(),
      });
    }, [audioRef]);

    // Drive the live video canvas while Video PiP is open.
    // Uses rAF when tab is visible and switches to setInterval when tab is hidden
    // (so lyrics keep animating smoothly while the user uses other apps on iPad!).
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
          drawCanvasFrame();
          timerId = window.setInterval(() => {
            if (!stopped) drawCanvasFrame();
          }, 33);
        } else {
          const tick = (now: number) => {
            if (stopped) return;
            if (now - lastDraw >= 30) {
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

      if (isPlaying && video.paused) {
        programmaticVideoOpRef.current = true;
        video
          .play()
          .catch(() => {
            // Ignore autoplay restriction on background switch
          })
          .finally(() => {
            window.setTimeout(() => {
              programmaticVideoOpRef.current = false;
            }, 80);
          });
      } else if (!isPlaying && !video.paused) {
        programmaticVideoOpRef.current = true;
        video.pause();
        window.setTimeout(() => {
          programmaticVideoOpRef.current = false;
        }, 80);
      }
      drawCanvasFrame();
    }, [activeMode, isPlaying, drawCanvasFrame]);

    // Immediately repaint frame on track / lyric change during Video PiP
    useEffect(() => {
      if (activeMode === 'video') {
        drawCanvasFrame();
      }
    }, [activeMode, track?.id, track?.artworkUrl, lyric, palette, drawCanvasFrame]);

    // Close both PiP modes cleanly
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

    // Open real system Picture-in-Picture (Document PiP on desktop Chrome/Edge, Video PiP on iPad/Safari/all others)
    const openPip = useCallback(async (): Promise<boolean> => {
      // 1. Desktop Document Picture-in-Picture (real always-on-top OS window with full interactive DOM)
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
          // Fall through to Video PiP if Document PiP was blocked/unavailable
          const msg = err instanceof Error ? err.message : String(err);
          console.warn('Document PiP unavailable, trying Video PiP:', msg);
        }
      }

      // 2. Native Video Picture-in-Picture (iPadOS Safari, iPadOS PWA, iOS, macOS Safari, Firefox, Chrome)
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video) {
        stateRef.current.onPipError('Picture-in-Picture is not ready yet.');
        return false;
      }

      try {
        // Draw initial crisp frame BEFORE attaching captureStream so Safari sees video dimensions immediately
        drawCanvasFrame();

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

        // Play muted canvas video stream (keeps user gesture fresh if already playing)
        if (video.paused) {
          await video.play();
        }
        if (video.readyState < 1) {
          await waitForVideoMetadata(video, 800);
        }

        // Check support AFTER attaching srcObject because iPadOS Safari can return false on an empty <video>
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
        // Guard: on iPadOS, tapping X to close PiP fires 'pause' right before leaving PiP.
        // Wait 140ms and verify PiP is still active before pausing the song!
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
        {/* Offscreen high-res 16:9 canvas feeding the system Video PiP stream */}
        <canvas
          ref={canvasRef}
          width={PIP_CANVAS_WIDTH}
          height={PIP_CANVAS_HEIGHT}
          aria-hidden="true"
          className="pointer-events-none fixed left-[-9999px] top-0 h-[540px] w-[960px] opacity-0"
        />

        {/* Muted video element kept rendered (not display:none) so iPadOS WebKit permits PiP */}
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          aria-hidden="true"
          className="pointer-events-none fixed bottom-0 left-0 h-[1px] w-[1px] opacity-0"
        />

        {/* React portal inside desktop Document Picture-in-Picture OS window */}
        {docPipWindow &&
          createPortal(
            <DocumentPipBody
              track={track}
              lyric={lyric}
              audioRef={audioRef}
              isPlaying={isPlaying}
              duration={duration}
              onSeek={onSeek}
              onTogglePlay={onTogglePlay}
              onPrev={onPrev}
              onNext={onNext}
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
