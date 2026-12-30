import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Upload, X } from 'lucide-react';
import { PendingZipSave, ToastMessage } from './constants';

interface AppOverlaysProps {
  isDraggingFiles: boolean;
  pendingZipSave: PendingZipSave | null;
  toast: ToastMessage | null;
  onSavePendingZip: (payload: { blob: Blob; fileName: string }) => void;
  onDismissPendingZip: () => void;
  onDismissToast: () => void;
}

export function AppOverlays({
  isDraggingFiles,
  pendingZipSave,
  toast,
  onSavePendingZip,
  onDismissPendingZip,
  onDismissToast,
}: AppOverlaysProps) {
  return (
    <>
      {/* Drag & Drop Full-Window Import Overlay */}
      <AnimatePresence>
        {isDraggingFiles && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-none fixed inset-0 z-[10005] flex items-center justify-center bg-ev-bg/85 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.94, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 8 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="rounded-3xl border-2 border-dashed border-ev-accent bg-ev-surface/95 px-10 py-12 text-center shadow-2xl"
            >
              <Upload className="mx-auto h-10 w-10 text-ev-accent" />
              <h3 className="font-display mt-4 text-xl font-semibold text-ev-text">
                Drop Audio, Lyric, or ZIP Backup Files
              </h3>
              <p className="mt-1.5 text-sm text-ev-muted">
                Supports MP3, WAV, M4A, OGG, FLAC audio, .ttml/.lrc/.yaml/.srt/.txt lyrics, and .zip backups
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ready-to-Save ZIP Banner (for iPadOS standalone PWA so user tap triggers native Share/Save without page reload) */}
      <AnimatePresence>
        {pendingZipSave && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="fixed bottom-24 left-1/2 z-[10002] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-ev-accent/40 bg-ev-surface/95 px-4 py-3 text-xs shadow-2xl backdrop-blur-xl"
          >
            <div className="min-w-0">
              <div className="font-semibold text-ev-text truncate">
                {pendingZipSave.fileName}
              </div>
              <div className="mt-0.5 text-ev-muted tabular-nums">
                {pendingZipSave.exportedTracks} songs · {pendingZipSave.exportedLyrics} lyrics ready
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onSavePendingZip({
                    blob: pendingZipSave.blob,
                    fileName: pendingZipSave.fileName,
                  })
                }
                className="min-h-[38px] rounded-xl bg-ev-accent px-3.5 py-2 text-xs font-semibold text-ev-on-accent hover:opacity-90 whitespace-nowrap"
              >
                Save to Files
              </button>
              <button
                type="button"
                onClick={onDismissPendingZip}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                aria-label="Dismiss ZIP ready prompt"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Toast Feedback */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id ?? toast.text}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 440, damping: 32 }}
            className={`fixed bottom-24 right-5 z-[10003] flex max-w-sm items-center gap-3 rounded-xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-red-400/35 bg-red-950/95 text-red-100'
                : 'border-ev-border bg-ev-elevated/95 text-ev-text'
            }`}
          >
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.action?.onAction;
                  onDismissToast();
                  fn?.();
                }}
                className="shrink-0 rounded-lg bg-ev-accent px-2.5 py-1.5 text-[11px] font-semibold text-ev-on-accent hover:opacity-90"
              >
                {toast.action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
