import { useCallback, useEffect, useRef, useState } from 'react';
import { TrackRecord } from '../types/music';
import {
  applyThemeToDocument,
  buildPaletteFromHex,
  DynamicArtworkPalette,
  extractArtworkPalette,
  getSavedTheme,
  ThemeId,
} from '../utils/themes';
import { COMBINE_CIRCLE_LYRICS_STORAGE_KEY } from '../app/constants';

export function useThemePreference(currentTrack: TrackRecord | null) {
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => getSavedTheme());
  const [dynamicPalette, setDynamicPalette] = useState<DynamicArtworkPalette>(() =>
    buildPaletteFromHex(null)
  );
  const dynamicPaletteRef = useRef<DynamicArtworkPalette>(dynamicPalette);
  dynamicPaletteRef.current = dynamicPalette;

  const [combineCircleAndLyrics, setCombineCircleAndLyrics] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMBINE_CIRCLE_LYRICS_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleCombineCircleAndLyrics = useCallback(() => {
    setCombineCircleAndLyrics((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COMBINE_CIRCLE_LYRICS_STORAGE_KEY, String(next));
      } catch {
        // Ignore private browsing storage restrictions
      }
      return next;
    });
  }, []);

  // Live album-artwork color extraction whenever the playing song or its cover image changes
  useEffect(() => {
    let cancelled = false;
    const immediate = buildPaletteFromHex(currentTrack?.dominantColor);
    setDynamicPalette(immediate);

    if (!currentTrack?.artworkUrl) {
      return;
    }

    extractArtworkPalette(currentTrack.artworkUrl, currentTrack.dominantColor)
      .then((extracted) => {
        if (!cancelled) {
          setDynamicPalette(extracted);
        }
      })
      .catch(() => {
        // Fallback already applied above
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.artworkUrl, currentTrack?.dominantColor]);

  // Apply either live Song Artwork palette or chosen manual template across the whole app
  useEffect(() => {
    applyThemeToDocument(activeTheme, dynamicPalette);
  }, [activeTheme, dynamicPalette]);

  return {
    activeTheme,
    setActiveTheme,
    dynamicPalette,
    dynamicPaletteRef,
    combineCircleAndLyrics,
    handleToggleCombineCircleAndLyrics,
  };
}
