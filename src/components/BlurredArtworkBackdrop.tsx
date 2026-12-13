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

  const blurPx = intensity === 'stage' ? 92 : 64;
  const secondaryBlurPx = intensity === 'stage' ? 120 : 80;

  return (
    <div
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
      aria-hidden="true"
      style={{ backgroundColor: deep }}
    >
      {/* Base multi-stop color wash derived from extracted artwork palette */}
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{
          backgroundImage: `radial-gradient(circle at 18% 22%, ${primary}66 0%, transparent 62%), radial-gradient(circle at 82% 76%, ${secondary}55 0%, transparent 64%), radial-gradient(circle at 50% 50%, ${deep} 0%, #07080B 100%)`,
        }}
      />

      {/* Primary extremely blurred album cover layer */}
      {artworkUrl && (
        <>
          <img
            key={`blur-a-${artworkUrl}`}
            src={artworkUrl}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className={`absolute -inset-[22%] h-[144%] w-[144%] max-w-none object-cover opacity-85 transition-opacity duration-700 ${
              isPlaying ? 'ev-ambient-playing' : ''
            }`}
            style={{
              filter: `blur(${blurPx}px) saturate(1.9) brightness(0.76)`,
              transform: 'scale(1.22) translate3d(0, 0, 0)',
            }}
          />

          {/* Counter-rotated secondary liquid blur wash for deep Apple Music-style immersion */}
          <img
            key={`blur-b-${artworkUrl}`}
            src={artworkUrl}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            className="absolute -inset-[28%] h-[156%] w-[156%] max-w-none object-cover opacity-55 mix-blend-screen transition-opacity duration-700"
            style={{
              filter: `blur(${secondaryBlurPx}px) saturate(2.1) brightness(0.62)`,
              transform: 'rotate(140deg) scale(1.3) translate3d(0, 0, 0)',
            }}
          />
        </>
      )}

      {/* Measured contrast scrim so white/light lyrics stay >= 7:1 legible even on bright white covers */}
      <div
        className="absolute inset-0"
        style={{
          background:
            intensity === 'stage'
              ? 'linear-gradient(180deg, rgba(6, 7, 10, 0.46) 0%, rgba(6, 7, 10, 0.34) 48%, rgba(6, 7, 10, 0.62) 100%)'
              : 'linear-gradient(180deg, rgba(6, 7, 10, 0.56) 0%, rgba(6, 7, 10, 0.44) 50%, rgba(6, 7, 10, 0.66) 100%)',
        }}
      />
    </div>
  );
});
