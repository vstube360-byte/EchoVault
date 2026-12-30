import { useEffect } from 'react';
import type React from 'react';
import { TrackRecord } from '../types/music';
import { getPlaybackTimeSnapshot } from '../utils/backgroundStore';

interface UseKeyboardShortcutsOptions {
  currentTrack: TrackRecord | null;
  syncEditorTrack: TrackRecord | null;
  hasBlockingModal?: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (time: number) => void;
  onSetIsMuted: React.Dispatch<React.SetStateAction<boolean>>;
  onSetVolume: React.Dispatch<React.SetStateAction<number>>;
  onSetFullscreenLyricsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetNowPlayingOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetVisualizerOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  onSetSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSetMobileMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onCloseModals?: () => void;
}

export function useKeyboardShortcuts({
  currentTrack,
  syncEditorTrack,
  hasBlockingModal = false,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onSetIsMuted,
  onSetVolume,
  onSetFullscreenLyricsOpen,
  onSetNowPlayingOpen,
  onSetVisualizerOpen,
  onSetSettingsOpen,
  onSetMobileMenuOpen,
  onCloseModals,
}: UseKeyboardShortcutsOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (hasBlockingModal || syncEditorTrack !== null) {
          onCloseModals?.();
          return;
        }
        onSetSettingsOpen(false);
        onSetFullscreenLyricsOpen(false);
        onSetNowPlayingOpen(false);
        onSetVisualizerOpen?.(false);
        onSetMobileMenuOpen(false);
        onCloseModals?.();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable ||
        syncEditorTrack !== null ||
        hasBlockingModal
      ) {
        return;
      }

      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) onNext();
        else {
          const maxDur =
            currentTrack && Number.isFinite(currentTrack.duration) && currentTrack.duration > 0
              ? currentTrack.duration
              : Infinity;
          onSeek(Math.min(maxDur, getPlaybackTimeSnapshot() + 5));
        }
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
    hasBlockingModal,
    onSetIsMuted,
    onSetVolume,
    onSetFullscreenLyricsOpen,
    onSetNowPlayingOpen,
    onSetVisualizerOpen,
    onSetSettingsOpen,
    onSetMobileMenuOpen,
    onCloseModals,
  ]);
}
