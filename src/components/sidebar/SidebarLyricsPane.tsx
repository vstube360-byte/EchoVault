import React from 'react';
import { Maximize2, MicVocal, Pause, Play, Waves } from 'lucide-react';
import {
  BeatAnimationTrack,
  LyricRecord,
  LyricsSourceId,
  TrackRecord,
} from '../../types/music';
import { DynamicArtworkPalette } from '../../utils/themes';
import { ArtworkTile } from '../ArtworkTile';
import { BlurredArtworkBackdrop } from '../BlurredArtworkBackdrop';
import { CircularWaveStage } from '../CircularWaveVisualizer';
import { LyricsView } from '../LyricsView';

interface SidebarLyricsPaneProps {
  scope: 'desktop' | 'mobile';
  isStageActive: boolean;
  currentTrack: TrackRecord | null;
  currentLyric: LyricRecord | null;
  preloadedAnimation: BeatAnimationTrack | null;
  dynamicPalette: DynamicArtworkPalette | null;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  combineCircleAndLyrics: boolean;
  isFetchingOnlineLyrics: boolean;
  fetchingSourceLabel: string | null;
  defaultLyricsSource: LyricsSourceId;
  failedSources: LyricsSourceId[];
  onToggleCombineCircleAndLyrics: () => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onImportLyricFile: (file: File, trackId: string) => void;
  onFetchOnlineLyrics: (
    track: TrackRecord,
    options?: { preferredSource?: LyricsSourceId; sourceOnly?: boolean }
  ) => void;
  onUpdateOffset: (trackId: string, offsetMs: number) => void;
  onRemoveLyrics: (trackId: string) => void;
  onOpenSyncEditor: () => void;
  onOpenNowPlaying: () => void;
  onOpenFullscreenLyrics: () => void;
  onCloseMobile: () => void;
}

export const SidebarLyricsPane: React.FC<SidebarLyricsPaneProps> = ({
  isStageActive,
  currentTrack,
  currentLyric,
  preloadedAnimation,
  dynamicPalette,
  audioRef,
  isPlaying,
  combineCircleAndLyrics,
  isFetchingOnlineLyrics,
  fetchingSourceLabel,
  defaultLyricsSource,
  failedSources,
  onToggleCombineCircleAndLyrics,
  onTogglePlay,
  onSeek,
  onImportLyricFile,
  onFetchOnlineLyrics,
  onUpdateOffset,
  onRemoveLyrics,
  onOpenSyncEditor,
  onOpenNowPlaying,
  onOpenFullscreenLyrics,
  onCloseMobile,
}) => {
  if (!currentTrack) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-ev-border bg-ev-elevated">
            <MicVocal className="h-5 w-5 text-ev-accent" />
          </div>
          <p className="text-sm font-medium text-ev-text">No song playing</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <BlurredArtworkBackdrop
        artworkUrl={currentTrack.artworkUrl}
        dominantColor={currentTrack.dominantColor}
        palette={dynamicPalette}
        isPlaying={isPlaying}
        intensity="sidebar"
      />

      <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.1] bg-black/28 px-4 py-2.5 text-[#F5F3EE]">
        <button
          type="button"
          onClick={() => {
            onOpenNowPlaying();
            onCloseMobile();
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
          title="Open Now Playing"
        >
          <ArtworkTile
            src={currentTrack.artworkUrl}
            alt={currentTrack.title}
            dominantColor={currentTrack.dominantColor}
            iconSize="sm"
            className="h-10 w-10 shrink-0 rounded-lg shadow-md ring-1 ring-white/15"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-white">
              {currentTrack.title}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-white/70">
              {currentTrack.artist}
            </div>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePlay}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-white transition-colors hover:bg-white/12"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onToggleCombineCircleAndLyrics}
            aria-pressed={combineCircleAndLyrics}
            className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
              combineCircleAndLyrics
                ? 'bg-ev-accent/25 text-ev-accent ring-1 ring-ev-accent/45'
                : 'text-white/75 hover:bg-white/12 hover:text-white'
            }`}
            aria-label={
              combineCircleAndLyrics
                ? 'Hide Music Circle in Lyrics tab'
                : 'Combine Music Circle with Lyrics tab'
            }
            title={
              combineCircleAndLyrics
                ? 'Music Circle combined (click to hide)'
                : 'Combine Music Circle + Lyrics'
            }
          >
            <Waves className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenFullscreenLyrics();
              onCloseMobile();
            }}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/12 hover:text-white"
            aria-label="Open fullscreen lyrics"
            title="Fullscreen Lyrics"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {combineCircleAndLyrics && audioRef && (
        <div className="relative z-10 flex h-[196px] shrink-0 items-center justify-center border-b border-white/[0.08] px-3 py-2">
          <CircularWaveStage
            isActive={isStageActive}
            track={currentTrack}
            audioRef={audioRef}
            preloadedAnimation={preloadedAnimation}
            isPlaying={isPlaying}
            visualMode="drift"
            themeId="track"
            accentColorOverride={dynamicPalette?.artPrimary}
            maxStageSize={204}
          />
        </div>
      )}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden p-4">
        <LyricsView
          track={currentTrack}
          lyric={currentLyric}
          audioRef={audioRef}
          isPlaying={isPlaying}
          isFetchingOnlineLyrics={isFetchingOnlineLyrics}
          fetchingSourceLabel={fetchingSourceLabel}
          defaultLyricsSource={defaultLyricsSource}
          failedSources={failedSources}
          onSeek={onSeek}
          onImportLyricFile={onImportLyricFile}
          onFetchOnlineLyrics={onFetchOnlineLyrics}
          onUpdateOffset={onUpdateOffset}
          onRemoveLyrics={onRemoveLyrics}
          onOpenSyncEditor={onOpenSyncEditor}
          onOpenFullscreenLyrics={() => {
            onOpenFullscreenLyrics();
            onCloseMobile();
          }}
          compact
          cinemaMode
        />
      </div>
    </div>
  );
};
