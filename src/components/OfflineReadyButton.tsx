import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { OfflinePrepProgress, OfflineStatusSnapshot } from '../utils/offlineCache';

interface OfflineReadyButtonProps {
  status: OfflineStatusSnapshot;
  isCaching: boolean;
  progress: OfflinePrepProgress | null;
  isOnline: boolean;
  onLoadOffline: () => void;
  variant?: 'toolbar' | 'sidebar' | 'card';
}

export const OfflineReadyButton: React.FC<OfflineReadyButtonProps> = ({
  status,
  isCaching,
  progress,
  isOnline,
  onLoadOffline,
  variant = 'toolbar',
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);

  useEffect(() => {
    if (!detailsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsOpen]);

  const formattedLastSync = status.lastSyncedAt
    ? new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  const handlePrimaryClick = () => {
    if (isCaching) return;
    if (!status.isReady && isOnline) {
      onLoadOffline();
    } else {
      setDetailsOpen(true);
    }
  };

  const renderModal = () => {
    if (!detailsOpen) return null;
    return (
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-bundle-title"
        onClick={() => setDetailsOpen(false)}
      >
        <div
          className="w-full max-w-md rounded-2xl border border-ev-border bg-ev-surface p-6 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id="offline-bundle-title" className="font-display text-lg font-semibold text-ev-text">
                {status.isReady ? 'Ready for Offline Mode' : 'Prepare App for Offline Use'}
              </h3>
              <p className="mt-1 text-xs text-ev-muted">
                {isOnline
                  ? 'Download the app shell and verify local songs so EchoVault opens even with Wi-Fi off.'
                  : 'Wi-Fi is off — EchoVault is running directly from your offline cache.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDetailsOpen(false)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ev-muted hover:bg-ev-hover hover:text-ev-text"
              aria-label="Close offline status dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-5 space-y-2.5 rounded-xl border border-ev-border bg-ev-elevated p-4 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-ev-muted">
                <WifiOff className="h-3.5 w-3.5 text-ev-accent" />
                Offline App Engine
              </span>
              <span className="font-medium text-ev-text">
                {status.swActive ? 'Active & Cached' : 'Pending Load'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-ev-muted">
                <CloudDownload className="h-3.5 w-3.5 text-ev-accent" />
                Cached App Files
              </span>
              <span className="font-mono-tabular font-medium text-ev-text">
                {status.cachedShellAssets} files
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-ev-muted">
                <HardDrive className="h-3.5 w-3.5 text-ev-accent" />
                Offline Songs Verified
              </span>
              <span className="font-mono-tabular font-medium text-ev-text">
                {status.cachedTracksCount} / {status.totalTracksCount}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-ev-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-ev-accent" />
                Storage Protection
              </span>
              <span className="font-medium text-ev-text">
                {status.persistedStorage ? 'Persistent' : 'Standard'}
              </span>
            </div>
            {formattedLastSync && (
              <div className="flex items-center justify-between gap-3 border-t border-ev-border pt-2.5">
                <span className="text-ev-muted">Last Offline Sync</span>
                <span className="font-mono-tabular text-ev-text">{formattedLastSync}</span>
              </div>
            )}
          </div>

          {isCaching && progress && (
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-ev-text">{progress.label}</span>
                <span className="font-mono-tabular font-medium text-ev-accent">
                  {progress.percent}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-ev-hover">
                <div
                  className="h-full bg-ev-accent transition-all duration-200"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          <p className="mt-4 text-[11px] leading-relaxed text-ev-muted">
            Tip: For the smoothest offline launch on iPad or mobile, tap <strong className="text-ev-text">Add to Home Screen</strong> or <strong className="text-ev-text">Install EchoVault</strong> after loading offline.
          </p>

          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={onLoadOffline}
              disabled={isCaching || !isOnline}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-ev-accent px-4 py-2.5 text-sm font-semibold text-ev-on-accent transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {isCaching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              <span>
                {isCaching
                  ? `Loading ${progress?.percent ?? 0}%`
                  : status.isReady
                    ? 'Refresh Offline Copy'
                    : 'Load App Offline'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDetailsOpen(false)}
              className="min-h-[44px] rounded-xl border border-ev-border px-4 py-2.5 text-sm font-medium text-ev-text hover:bg-ev-hover"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (variant === 'card') {
    return (
      <>
        <div className="rounded-2xl border border-ev-border bg-ev-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {status.isReady ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-ev-accent" />
                ) : (
                  <CloudDownload className="h-5 w-5 shrink-0 text-ev-accent" />
                )}
                <h2 className="font-display text-base font-semibold text-ev-text">
                  {status.isReady ? 'App Loaded for Offline Access' : 'Load EchoVault for Offline Use'}
                </h2>
              </div>
              <p className="mt-1 text-xs text-ev-muted">
                {isCaching && progress
                  ? `${progress.label} (${progress.percent}%)`
                  : status.isReady
                    ? `${status.cachedShellAssets} app files & ${status.cachedTracksCount} songs ready without Wi-Fi${formattedLastSync ? ` · Updated ${formattedLastSync}` : ''}`
                    : 'Cache the app shell, interface, artwork, and lyrics so EchoVault opens even when Wi-Fi is off.'}
              </p>
            </div>

            <button
              type="button"
              onClick={onLoadOffline}
              disabled={isCaching || !isOnline}
              className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-50 ${
                status.isReady
                  ? 'border border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover'
                  : 'bg-ev-accent text-ev-on-accent hover:opacity-90'
              }`}
            >
              {isCaching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : status.isReady ? (
                <RefreshCw className="h-4 w-4 text-ev-accent" />
              ) : (
                <CloudDownload className="h-4 w-4" />
              )}
              <span>
                {isCaching
                  ? `Caching ${progress?.percent ?? 0}%`
                  : status.isReady
                    ? 'Update Offline Cache'
                    : 'Load Offline Now'}
              </span>
            </button>
          </div>

          {isCaching && progress && (
            <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-ev-hover">
              <div
                className="h-full bg-ev-accent transition-all duration-200"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          )}
        </div>
        {renderModal()}
      </>
    );
  }

  if (variant === 'sidebar') {
    return (
      <>
        <button
          type="button"
          onClick={handlePrimaryClick}
          disabled={isCaching}
          className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            status.isReady
              ? 'border-ev-accent/35 bg-ev-accent/10 text-ev-text hover:bg-ev-accent/16'
              : 'border-ev-border bg-ev-elevated text-ev-text hover:bg-ev-hover'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            {isCaching ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />
            ) : status.isReady ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-ev-accent" />
            ) : (
              <CloudDownload className="h-4 w-4 shrink-0 text-ev-accent" />
            )}
            <span className="truncate">
              {isCaching
                ? `Loading ${progress?.percent ?? 0}%`
                : status.isReady
                  ? 'Offline Ready'
                  : 'Load App Offline'}
            </span>
          </span>
          {status.isReady && !isCaching && (
            <span className="font-mono-tabular text-[11px] text-ev-muted">
              {status.cachedTracksCount}
            </span>
          )}
        </button>
        {renderModal()}
      </>
    );
  }

  // Default: compact toolbar button
  return (
    <>
      <button
        type="button"
        onClick={handlePrimaryClick}
        disabled={isCaching}
        title={
          status.isReady
            ? 'App is cached and ready to open without Wi-Fi. Click for offline details.'
            : 'Cache the app so it opens even when Wi-Fi is off'
        }
        className={`flex min-h-[42px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
          status.isReady
            ? 'border-ev-accent/40 bg-ev-accent/12 text-ev-text hover:bg-ev-accent/20'
            : 'border-ev-border bg-ev-surface text-ev-text hover:bg-ev-hover'
        }`}
      >
        {isCaching ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ev-accent" />
        ) : status.isReady ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-ev-accent" />
        ) : (
          <CloudDownload className="h-4 w-4 shrink-0 text-ev-accent" />
        )}
        <span className="hidden sm:inline">
          {isCaching
            ? `Caching ${progress?.percent ?? 0}%`
            : status.isReady
              ? 'Offline Ready'
              : 'Load Offline'}
        </span>
      </button>
      {renderModal()}
    </>
  );
};
