import { useCallback, useEffect, useMemo, useState } from 'react';
import type React from 'react';
import { NavSection } from '../types/music';
import {
  AppRouteState,
  buildPathFromRoute,
  getDocumentTitleForRoute,
  parseRouteFromPathname,
} from '../utils/router';

export function useAppRouting(
  initialSection: NavSection,
  mainScrollRef: React.RefObject<HTMLElement | null>
) {
  const initialRouteResolution = useMemo(
    () =>
      parseRouteFromPathname(
        typeof window !== 'undefined' ? window.location.pathname : '/',
        initialSection
      ),
    [initialSection]
  );

  const [activeSection, setActiveSection] = useState<NavSection>(
    initialRouteResolution.route.section
  );
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(
    initialRouteResolution.route.album
  );
  const [selectedArtist, setSelectedArtist] = useState<string | null>(
    initialRouteResolution.route.artist
  );

  const navigateTo = useCallback(
    (next: AppRouteState, options?: { replace?: boolean }) => {
      setActiveSection(next.section);
      setSelectedAlbum(next.album);
      setSelectedArtist(next.artist);

      const nextPath = buildPathFromRoute(next);
      if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
        if (options?.replace) {
          window.history.replaceState(null, '', nextPath);
        } else {
          window.history.pushState(null, '', nextPath);
        }
      }
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    },
    [mainScrollRef]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expectedPath = buildPathFromRoute(initialRouteResolution.route);
    if (!initialRouteResolution.matchedExplicitPath && window.location.pathname !== expectedPath) {
      window.history.replaceState(null, '', expectedPath);
    }
  }, [initialRouteResolution]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const { route } = parseRouteFromPathname(window.location.pathname, 'songs');
      setActiveSection(route.section);
      setSelectedAlbum(route.album);
      setSelectedArtist(route.artist);
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [mainScrollRef]);

  useEffect(() => {
    document.title = getDocumentTitleForRoute({
      section: activeSection,
      album: selectedAlbum,
      artist: selectedArtist,
    });
  }, [activeSection, selectedAlbum, selectedArtist]);

  return {
    activeSection,
    selectedAlbum,
    selectedArtist,
    navigateTo,
  };
}
