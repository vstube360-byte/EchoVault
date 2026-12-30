import { useEffect } from 'react';
import type React from 'react';
import { TrackRecord } from '../types/music';
import { getPlaybackTimeSnapshot } from '../utils/backgroundStore';

interface UseKeyboardShortcutsOptions {
  currentTrack: TrackRecord | null;
  syncEditorTrack: TrackRecord | null;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (time: number) => void;
  onSetIsMuted: React.Dispatch<React.SetStateAction<boolean>>;
  onSetVolume: React.Dispatch<React.SetStateAction<number>>;
  onSetFullscreenLyricsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetNowPlayingOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetMobileMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useKeyboardShortcuts({
  currentTrack,
  syncEditorTrack,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onSetIsMuted,
  onSetVolume,
  onSetFullscreenLyricsOpen,
  onSetNowPlayingOpen,
  onSetSettingsOpen,
  onSetMobileMenuOpen,
}: UseKeyboardShortcutsOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        syncEditorTrack !== null
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) onNext();
        else onSeek(getPlaybackTimeSnapshot() + 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) onPrev();
        else onSeek(Math.max(0, getPlaybackTimeSnapshot() - 5));
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        onSetIsMuted(false);
        onSetVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        onSetVolume((v) => Math.max(0, Number((v - 0.05).toFixed(2))));
      } else if (e.code === 'KeyM') {
        onSetIsMuted((m) => !m);
      } else if (e.code === 'KeyL' && currentTrack) {
        onSetFullscreenLyricsOpen((v) => !v);
      } else if (e.code === 'KeyF' && currentTrack) {
        onSetNowPlayingOpen((v) => !v);
      } else if (e.code === 'Escape') {
        onSetSettingsOpen(false);
        onSetFullscreenLyricsOpen(false);
        onSetNowPlayingOpen(false);
        onSetMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    onTogglePlay,
    onNext,
    onPrev,
    onSeek,
    currentTrack,
    syncEditorTrack,
    onSetIsMuted,
    onSetVolume,
    onSetFullscreenLyricsOpen,
    onSetNowPlayingOpen,
    onSetSettingsOpen,
    onSetMobileMenuOpen,
  ]);
}
