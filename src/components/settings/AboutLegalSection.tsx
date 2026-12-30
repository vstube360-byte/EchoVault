import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Shield } from 'lucide-react';

export const AboutLegalSection: React.FC = () => {
  const [expandedPanel, setExpandedPanel] = useState<'privacy' | 'terms' | null>(null);

  const toggle = (panel: 'privacy' | 'terms') => {
    setExpandedPanel((prev) => (prev === panel ? null : panel));
  };

  return (
    <section aria-labelledby="settings-about-heading" className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="settings-about-heading" className="font-display text-base font-semibold text-ev-text">
            About, Privacy &amp; Attribution
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ev-muted">
            EchoVault is a local-first offline audio player. Your imported music, playlists, artwork, and saved lyrics remain on your device.
          </p>
        </div>
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-ev-accent" aria-hidden="true" />
      </div>

      <div className="space-y-2">
        <div className="rounded-xl border border-ev-border bg-ev-elevated/60 overflow-hidden">
          <button
            type="button"
            onClick={() => toggle('privacy')}
            aria-expanded={expandedPanel === 'privacy'}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover"
          >
            <span>Privacy Policy (Local-First)</span>
            {expandedPanel === 'privacy' ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-ev-muted" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-ev-muted" />
            )}
          </button>
          {expandedPanel === 'privacy' && (
            <div className="border-t border-ev-border px-4 py-3 text-xs leading-relaxed text-ev-muted space-y-2">
              <p>
                EchoVault does not require an account, does not upload your audio files, and does not sell or share personal data. All tracks, playlists, and edited tags are stored locally in your browser&apos;s IndexedDB storage.
              </p>
              <p>
                When you choose to look up or romanize lyrics online, only the track title, artist, duration, or lyric text is sent through the lyrics lookup endpoint to retrieve matching lyrics. You can disable online lookups anytime by pausing the lyrics queue or staying offline.
              </p>
              <p>
                You can export your complete library as a ZIP archive or permanently clear all stored data at any time from Offline Storage.
              </p>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-ev-border bg-ev-elevated/60 overflow-hidden">
          <button
            type="button"
            onClick={() => toggle('terms')}
            aria-expanded={expandedPanel === 'terms'}
            className="flex min-h-[46px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium text-ev-text transition-colors hover:bg-ev-hover"
          >
            <span>Terms &amp; Third-Party Attribution</span>
            {expandedPanel === 'terms' ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-ev-muted" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-ev-muted" />
            )}
          </button>
          {expandedPanel === 'terms' && (
            <div className="border-t border-ev-border px-4 py-3 text-xs leading-relaxed text-ev-muted space-y-2">
              <p>
                Only import audio files and lyric files you own or have permission to use. Online lyrics lookup integrates optional third-party catalogs (LRCLIB, NetEase, Kugou, and Lyrics.ovh); lyrics remain the property of their respective copyright holders.
              </p>
              <p>
                Built with React, TypeScript, Tailwind CSS, Lucide Icons, Motion, JSZip, Kuroshiro, and pinyin-pro. Supported local metadata formats include ID3v2.2/2.3/2.4 (MP3), FLAC Vorbis Comments &amp; Pictures, OGG/Opus Tags, and M4A/MP4 atoms.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
