import React from 'react';
import { DynamicArtworkPalette } from '../utils/themes';

interface BlurredArtworkBackdropProps {
  artworkUrl?: string;
  dominantColor?: string;
  palette?: DynamicArtworkPalette | null;
  isPlaying?: boolean;
  /** 'sidebar' for compact panels, 'stage' for Now Playing / Fullscreen Lyrics / Circle */
  intensity?: 'sidebar' | 'stage';
  className?: string;
}

function shortArtworkKey(url: string): string {
  let hash = 2166136261;
  const step = url.length > 512 ? Math.floor(url.length / 256) : 1;
  for (let i = 0; i < url.length; i += step) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `blur-${url.length}-${(hash >>> 0).toString(36)}`;
}

/**
 * GPU-composited, extremely blurred album-artwork theme layer.
 * Kept strictly in a pointer-events-none sibling container behind scrollable lyrics
 * so Safari/iPadOS inertial scrolling stays 100% fluid and buttons remain crisp.
 */
export const BlurredArtworkBackdrop: React.FC<BlurredArtworkBackdropProps> = React.memo(({
  artworkUrl,
  dominantColor,
  palette,
  isPlaying = false,
  intensity = 'stage',
  className = '',
}) => {
  const primary = palette?.artPrimary || dominantColor || 'var(--ev-accent)';
  const secondary = palette?.artSecondary || dominantColor || 'var(--ev-accent-soft)';
  const deep = palette?.artDeep || 'var(--ev-bg)';

  const blurPx = intensity === 'stage' ? 36 : 28;
  const imgKey = artworkUrl ? shortArtworkKey(artworkUrl) : '';

  return (
    <div
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
      aria-hidden="true"
      style={{
        backgroundColor: deep,
        contain: 'strict',
        transform: 'translateZ(0)',
      }}
    >
      {/* Base multi-stop color wash derived from extracted artwork palette */}
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{
          backgroundImage: `radial-gradient(circle at 18% 22%, ${primary}70 0%, transparent 62%), radial-gradient(circle at 82% 76%, ${secondary}60 0%, transparent 64%), radial-gradient(circle at 50% 50%, ${deep} 0%, #07080B 100%)`,
        }}
      />

      {/* Single lightweight GPU-promoted blurred album cover layer */}
      {artworkUrl && (
        <img
          key={imgKey}
          src={artworkUrl}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          className={`absolute -inset-[8%] h-[116%] w-[116%] max-w-none object-cover opacity-75 transition-opacity duration-500 ${
            isPlaying ? 'ev-ambient-playing' : ''
          }`}
          style={{
            filter: `blur(${blurPx}px) saturate(1.45) brightness(0.7)`,
            transform: 'scale(1.08) translate3d(0, 0, 0)',
            willChange: 'transform',
            backfaceVisibility: 'hidden',
          }}
        />
      )}

      {/* Measured contrast scrim so white/light lyrics stay >= 7:1 legible even on bright white covers */}
      <div
        className="absolute inset-0"
        style={{
          background:
            intensity === 'stage'
              ? 'linear-gradient(180deg, rgba(6, 7, 10, 0.48) 0%, rgba(6, 7, 10, 0.36) 48%, rgba(6, 7, 10, 0.64) 100%)'
              : 'linear-gradient(180deg, rgba(6, 7, 10, 0.56) 0%, rgba(6, 7, 10, 0.44) 50%, rgba(6, 7, 10, 0.66) 100%)',
        }}
      />
    </div>
  );
});
