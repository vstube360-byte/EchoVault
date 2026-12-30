import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-ev-accent/35 bg-ev-accent/12 px-3.5 py-2 text-xs font-semibold text-ev-accent transition-colors hover:bg-ev-accent/22 whitespace-nowrap"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>Install EchoVault</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-ev-border bg-ev-elevated px-3.5 py-2 text-xs font-medium text-ev-text transition-colors hover:bg-ev-hover whitespace-nowrap"
        >
          <Share className="h-3.5 w-3.5 text-ev-accent shrink-0" />
          <span>Add to iPad Home</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-2xl border border-ev-border bg-ev-surface p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <h3 id="ios-install-title" className="font-display text-lg font-semibold text-ev-text">
                  Install on iPadOS / iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-ev-muted hover:bg-ev-hover hover:text-ev-text"
                  aria-label="Close install instructions"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-ev-muted">
                <li>
                  1. Tap the <strong className="text-ev-text">Share</strong> icon in Safari&apos;s toolbar.
                </li>
                <li>
                  2. Scroll down and select <strong className="text-ev-text">Add to Home Screen</strong>.
                </li>
                <li>
                  3. Launch EchoVault offline from your Home Screen in full-screen standalone mode.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 min-h-[44px] w-full rounded-xl bg-ev-accent py-2.5 text-sm font-semibold text-ev-on-accent hover:opacity-90"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
