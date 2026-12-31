import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Film,
  Image as ImageIcon,
  ImagePlus,
  ListMusic,
  Loader2,
  PanelRightClose,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { TrackRecord } from '../types/music';
import {
  CANVAS_MEDIA_ACCEPT,
  clearTrackCanvasMedia,
  fetchMediaArtForTrack,
  getTrackCanvasMedia,
  MediaArtItem,
  MediaArtResult,
  readCustomCanvasFile,
  resolveCoverArtworkUrl,
  saveTrackCanvasMedia,
  TrackCanvasMedia,
} from '../utils/mediaArtClient';
import { ArtworkTile } from './ArtworkTile';
import { SidebarQueuePane } from './sidebar/SidebarQueuePane';

export type RightSidebarTab = 'art' | 'queue';

interface RightSidebarProps {
  isOpen: boolean;
  activeTab: RightSidebarTab;
  onChangeTab: (tab: RightSidebarTab) => void;
  onClose: () => void;
  isOnline: boolean;
  queue: TrackRecord[];
  currentIndex: number;
  currentTrack: TrackRecord | null;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onJumpToQueueIndex: (index: number) => void;
  onMoveQueueItem: (fromIdx: number, toIdx: number) => void;
  onRemoveQueueItem: (index: number) => void;
  onClearUpNext: () => void;
  onApplyCoverArtwork: (trackId: string, artworkUrl: string, artworkBytes?: number) => Promise<void>;
  onNotify?: (text: string, tone?: 'info' | 'error') => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = React.memo(({
  isOpen,
  activeTab,
  onChangeTab,
  onClose,
  isOnline,
  queue,
  currentIndex,
  currentTrack,
  isPlaying,
  onTogglePlay,
  onJumpToQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearUpNext,
  onApplyCoverArtwork,
  onNotify,
}) => {
  const [canvasMedia, setCanvasMedia] = useState<TrackCanvasMedia | null>(null);
  const [artResult, setArtResult] = useState<MediaArtResult | null>(null);
  const [isLoadingArt, setIsLoadingArt] = useState(false);
  const [isUploadingCanvas, setIsUploadingCanvas] = useState(false);
  const [applyingCoverId, setApplyingCoverId] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);
  const trackId = currentTrack?.id ?? null;

  const loadArtForTrack = useCallback(
    async (track: TrackRecord, forceRefresh = false) => {
      const seq = ++reqSeqRef.current;
      setIsLoadingArt(true);
      try {
        const res = await fetchMediaArtForTrack(track, { forceRefresh });
        if (seq !== reqSeqRef.current) return;
        setArtResult(res);
      } catch {
        if (seq !== reqSeqRef.current) return;
        setArtResult({ artwork: [], images: [], gifs: [], sources: [], query: track.title });
      } finally {
        if (seq === reqSeqRef.current) {
          setIsLoadingArt(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    setHeroImgFailed(false);
    if (!currentTrack) {
      setCanvasMedia(null);
      setArtResult(null);
      setIsLoadingArt(false);
      return;
    }

    let cancelled = false;
    getTrackCanvasMedia(currentTrack.id)
      .then((saved) => {
        if (!cancelled) setCanvasMedia(saved);
      })
      .catch(() => {
        if (!cancelled) setCanvasMedia(null);
      });

    if (isOpen) {
      void loadArtForTrack(currentTrack, false);
    }

    return () => {
      cancelled = true;
    };
  }, [trackId, isOpen, currentTrack?.title, currentTrack?.artist, loadArtForTrack]);

  const galleryItems = useMemo(() => {
    if (!artResult) return [] as MediaArtItem[];
    const seen = new Set<string>();
    const combined: MediaArtItem[] = [];
    for (const item of [...artResult.gifs, ...artResult.artwork, ...artResult.images]) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      combined.push(item);
    }
    return combined;
  }, [artResult]);

  // If no custom canvas is saved, show any looping visual, or fall back to the first official cover if the track has no artwork yet.
  const autoVisual = useMemo<TrackCanvasMedia | null>(() => {
    if (!currentTrack) return null;
    if (artResult?.gifs?.length) {
      const first = artResult.gifs[0];
      return {
        trackId: currentTrack.id,
        kind: first.kind === 'video' ? 'video' : 'gif',
        src: first.url,
        label: first.title,
        source: 'internet',
        updatedAt: 0,
      };
    }
    if (!currentTrack.artworkUrl && artResult?.artwork?.length) {
      const firstCover = artResult.artwork[0];
      return {
        trackId: currentTrack.id,
        kind: 'image',
        src: firstCover.url,
        label: firstCover.title,
        source: 'internet',
        updatedAt: 0,
      };
    }
    return null;
  }, [currentTrack, artResult]);

  const activeHero = canvasMedia ?? autoVisual;

  const handleSelectCanvasItem = async (item: MediaArtItem) => {
    if (!currentTrack) return;
    setHeroImgFailed(false);
    const nextMedia: TrackCanvasMedia = {
      trackId: currentTrack.id,
      kind: item.kind === 'video' ? 'video' : item.kind === 'gif' ? 'gif' : 'image',
      src: item.url,
      label: item.title,
      source: 'internet',
      updatedAt: Date.now(),
    };
    setCanvasMedia(nextMedia);
    try {
      await saveTrackCanvasMedia(nextMedia);
    } catch {
      onNotify?.('Could not save visual.', 'error');
    }
  };

  const handleApplyCoverItem = async (item: MediaArtItem) => {
    if (!currentTrack || item.kind === 'video' || item.kind === 'gif') return;
    setApplyingCoverId(item.id);
    try {
      const resolved = await resolveCoverArtworkUrl(item.url);
      await onApplyCoverArtwork(currentTrack.id, resolved.artworkUrl, resolved.artworkBytes);
    } catch {
      onNotify?.('Could not apply cover art.', 'error');
    } finally {
      setApplyingCoverId(null);
    }
  };

  const handleUploadCanvasFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentTrack) return;

    setIsUploadingCanvas(true);
    setHeroImgFailed(false);
    try {
      const media = await readCustomCanvasFile(currentTrack.id, file);
      await saveTrackCanvasMedia(media);
      setCanvasMedia(media);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Could not attach media.',
        'error'
      );
    } finally {
      setIsUploadingCanvas(false);
    }
  };

  const handleClearCanvas = async () => {
    if (!currentTrack) return;
    setCanvasMedia(null);
    setHeroImgFailed(false);
    try {
      await clearTrackCanvasMedia(currentTrack.id);
    } catch {
      // Ignore cleanup errors
    }
  };

  const tabs: Array<{
    id: RightSidebarTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'art', label: 'Now Playing', icon: Film },
    {
      id: 'queue',
      label: 'Queue',
      icon: ListMusic,
      count: queue.length > 0 ? queue.length : undefined,
    },
  ];

  const renderContent = (scope: 'desktop' | 'mobile') => (
    <aside
      aria-label="Now playing and queue sidebar"
      className="flex h-full min-h-0 w-[312px] lg:w-[324px] xl:w-[356px] shrink-0 flex-col border-l border-ev-border bg-ev-sidebar select-none transition-colors duration-200"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={CANVAS_MEDIA_ACCEPT}
        onChange={handleUploadCanvasFile}
        className="hidden"
        aria-hidden="true"
      />

      {/* Header */}
      <div className="pt-safe flex shrink-0 items-center justify-between gap-2 px-4 pb-2.5">
        <span className="font-display text-sm font-semibold tracking-tight text-ev-text truncate">
          {activeTab === 'art' ? 'Now Playing' : 'Queue'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ev-muted transition-colors hover:bg-ev-hover hover:text-ev-text"
          aria-label="Close right sidebar"
          title="Hide right sidebar"
        >
          {scope === 'desktop' ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <X className="h-5 w-5" />
          )}
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="shrink-0 border-b border-ev-border px-4 pb-3">
        <div
          className="grid grid-cols-2 gap-1 rounded-xl bg-ev-hover p-1"
          role="tablist"
          aria-label="Right sidebar view"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onChangeTab(tab.id)}
                className={`relative flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  isSelected ? 'text-ev-text' : 'text-ev-muted hover:text-ev-text'
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId={`right-sidebar-tab-${scope}`}
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-ev-elevated shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
                    isSelected ? 'text-ev-accent' : 'text-ev-muted'
                  }`}
                />
                <span className="relative z-10">{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className="relative z-10 font-mono-tabular text-[10px] text-ev-muted">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'queue' ? (
          <SidebarQueuePane
            queue={queue}
            currentIndex={currentIndex}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            onTogglePlay={onTogglePlay}
            onJumpToQueueIndex={onJumpToQueueIndex}
            onMoveQueueItem={onMoveQueueItem}
            onRemoveQueueItem={onRemoveQueueItem}
            onClearUpNext={onClearUpNext}
          />
        ) : !currentTrack ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
              <ImageIcon className="h-5 w-5 text-ev-accent" />
            </div>
          </div>
        ) : (
          <div className="ev-scroll min-h-0 flex-1 space-y-3 overflow-y-auto touch-pan-y px-4 py-3.5">
            {/* Hero Visual Card (always displays artwork/visual without being covered) */}
            <div className="relative overflow-hidden rounded-2xl border border-ev-border bg-ev-elevated shadow-lg">
              <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#12151C]">
                {activeHero && !heroImgFailed ? (
                  activeHero.kind === 'video' ? (
                    <video
                      key={activeHero.src}
                      src={activeHero.src}
                      autoPlay
                      loop
                      muted
                      playsInline
                      onError={() => setHeroImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      key={activeHero.src}
                      src={activeHero.src}
                      alt={currentTrack.title}
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  )
                ) : (
                  <ArtworkTile
                    src={currentTrack.artworkUrl}
                    alt={currentTrack.title}
                    title={currentTrack.title}
                    dominantColor={currentTrack.dominantColor}
                    iconSize="lg"
                    className="h-full w-full"
                  />
                )}

                {/* Minimal icon-only controls */}
                <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
                  {canvasMedia && (
                    <button
                      type="button"
                      onClick={() => void handleClearCanvas()}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-black/55 text-white/90 backdrop-blur-sm transition-colors hover:bg-red-500/80 hover:text-white"
                      title="Reset"
                      aria-label="Reset visual"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!isOnline || isLoadingArt}
                    onClick={() => void loadArtForTrack(currentTrack, true)}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-black/55 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/75 hover:text-white disabled:opacity-45"
                    aria-label="Refresh artwork"
                    title="Refresh"
                  >
                    {isLoadingArt ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isUploadingCanvas}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-black/55 text-white/90 backdrop-blur-sm transition-colors hover:bg-ev-accent hover:text-ev-on-accent disabled:opacity-60"
                    aria-label="Add GIF or image"
                    title="Add GIF or image"
                  >
                    {isUploadingCanvas ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {/* Track metadata scrim */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3.5 pb-3 pt-10">
                  <div className="truncate font-display text-base font-bold leading-tight text-white">
                    {currentTrack.title}
                  </div>
                  <div className="mt-0.5 truncate text-xs font-medium text-white/80">
                    {currentTrack.artist}
                  </div>
                  {(currentTrack.album && !/^unknown(\s+album)?$/i.test(currentTrack.album)) ||
                  currentTrack.year ? (
                    <div className="mt-0.5 truncate text-[11px] text-white/60">
                      {[
                        currentTrack.album && !/^unknown(\s+album)?$/i.test(currentTrack.album)
                          ? currentTrack.album
                          : '',
                        currentTrack.year ? String(currentTrack.year) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Clean Visual Gallery — Zero Labels or Source Text */}
            {isLoadingArt && galleryItems.length === 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="aspect-square animate-pulse rounded-xl bg-ev-hover"
                  />
                ))}
              </div>
            ) : galleryItems.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {galleryItems.map((item) => {
                  const isSelected = activeHero?.src === item.url;
                  const isApplying = applyingCoverId === item.id;
                  const canApplyCover = item.kind !== 'video' && item.kind !== 'gif';
                  return (
                    <div
                      key={item.id}
                      className={`group relative aspect-square overflow-hidden rounded-xl border bg-ev-elevated transition-all ${
                        isSelected
                          ? 'border-ev-accent ring-1 ring-ev-accent/50'
                          : 'border-ev-border hover:border-ev-accent/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectCanvasItem(item)}
                        className="h-full w-full cursor-pointer"
                        aria-label={item.title}
                      >
                        <img
                          src={item.thumbUrl}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </button>

                      {item.kind === 'video' && (
                        <div className="pointer-events-none absolute bottom-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm">
                          <Play className="h-3 w-3 fill-current" />
                        </div>
                      )}

                      {isSelected && (
                        <div className="pointer-events-none absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-ev-accent text-ev-on-accent shadow">
                          <Check className="h-3 w-3" strokeWidth={3} />
                        </div>
                      )}

                      {canApplyCover && (
                        <button
                          type="button"
                          disabled={isApplying}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleApplyCoverItem(item);
                          }}
                          title="Set as cover"
                          aria-label={`Set ${item.title} as cover`}
                          className="absolute right-1.5 top-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/60 text-white/90 opacity-0 backdrop-blur-sm transition-all hover:bg-ev-accent hover:text-ev-on-accent group-hover:opacity-100 focus:opacity-100 disabled:opacity-70"
                        >
                          {isApplying ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ImagePlus className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <>
      {isOpen && (
        <div className="hidden h-full min-h-0 shrink-0 lg:flex">
          {renderContent('desktop')}
        </div>
      )}

      <AnimatePresence>
        {isOpen && (
          <div className="fixed inset-0 z-40 flex justify-end lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/65 backdrop-blur-sm"
              onClick={onClose}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="relative z-10 flex h-full min-h-0"
            >
              {renderContent('mobile')}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});
