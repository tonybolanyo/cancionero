import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { getAppBaseUrl } from '../utils/appUrl';

export type AppRoute =
  | { name: 'catalog'; section?: 'catalog' | 'dashboard' }
  | { name: 'albums' }
  | { name: 'album-detail'; albumId: string }
  | { name: 'album-new' }
  | { name: 'album-edit'; albumId: string }
  | { name: 'song-detail'; songId: string }
  | { name: 'song-new'; initialAlbumId?: string }
  | { name: 'song-edit'; songId: string }
  | { name: 'songbook' }
  | { name: 'audio-analyzer' }
  | { name: 'about' }
  | { name: 'git-sync' }
  | { name: 'spotify-import' }
  | { name: 'video-visualizer'; songId?: string }
  | { name: 'scale-dictionary' }
  | { name: 'chord-dictionary' }
  | { name: 'docs'; slug?: string };

interface NavigationContextType {
  currentRoute: AppRoute;
  navigate: (routeOrPath: AppRoute | string) => void;
  goBack: (fallback?: AppRoute | string) => void;
  canGoBack: boolean;
}

const NavigationContext = createContext<NavigationContextType | undefined>(undefined);

function matchRelativeRoute(relativePath: string, queryPart?: string): AppRoute {
  const path = relativePath.replace(/^\/+|\/+$/g, '');

  if (!path || path === 'index.html' || path === 'catalogo' || path === 'canciones') {
    if (queryPart) {
      const params = new URLSearchParams(queryPart);
      const section = params.get('section');
      if (section === 'dashboard' || section === 'catalog') {
        return { name: 'catalog', section };
      }
      const legacySong = params.get('song');
      if (legacySong) {
        return { name: 'song-detail', songId: decodeURIComponent(legacySong) };
      }
    }
    return { name: 'catalog' };
  }

  if (path === 'albumes' || path === 'discografia') {
    return { name: 'albums' };
  }

  if (path === 'album/nuevo') {
    return { name: 'album-new' };
  }

  const albumEditMatch = path.match(/^album\/editar\/([^/]+)$/);
  if (albumEditMatch) {
    return { name: 'album-edit', albumId: decodeURIComponent(albumEditMatch[1]) };
  }

  const albumDetailMatch = path.match(/^album\/([^/]+)$/);
  if (albumDetailMatch) {
    return { name: 'album-detail', albumId: decodeURIComponent(albumDetailMatch[1]) };
  }

  if (path === 'cancion/nueva') {
    const params = new URLSearchParams(queryPart || '');
    const albumId = params.get('albumId') || undefined;
    return { name: 'song-new', initialAlbumId: albumId };
  }

  const songEditMatch = path.match(/^cancion\/editar\/([^/]+)$/);
  if (songEditMatch) {
    return { name: 'song-edit', songId: decodeURIComponent(songEditMatch[1]) };
  }

  const songDetailMatch = path.match(/^(?:cancion|song)\/([^/]+)$/);
  if (songDetailMatch) {
    return { name: 'song-detail', songId: decodeURIComponent(songDetailMatch[1]) };
  }

  if (path === 'cancionero-atril' || path === 'atril') {
    return { name: 'songbook' };
  }

  if (path === 'analizador-audio' || path === 'analizador') {
    return { name: 'audio-analyzer' };
  }

  if (path === 'acerca-de' || path === 'manifiesto') {
    return { name: 'about' };
  }

  if (path === 'git-sync' || path === 'sync') {
    return { name: 'git-sync' };
  }

  if (path === 'importar-spotify' || path === 'spotify') {
    return { name: 'spotify-import' };
  }

  if (path === 'visualizador' || path === 'video-youtube' || path === 'video') {
    const params = new URLSearchParams(queryPart || '');
    const songId = params.get('song') || undefined;
    return { name: 'video-visualizer', songId };
  }

  if (path === 'diccionario-escalas' || path === 'escalas') {
    return { name: 'scale-dictionary' };
  }

  if (path === 'diccionario-acordes' || path === 'acordes') {
    return { name: 'chord-dictionary' };
  }

  if (
    path === 'fundamentos' ||
    path === 'fundamentos/README.md' ||
    path === 'fundamentos/index.html' ||
    path === 'fundamentos/index.md' ||
    path === 'doc/fundamentos' ||
    path === 'doc/fundamentos/README.md'
  ) {
    return { name: 'docs' };
  }

  const docsMatch = path.match(/^(?:doc\/)?fundamentos\/([^/]+)$/i);
  if (docsMatch) {
    const cleanSlug = decodeURIComponent(docsMatch[1]).replace(/\.md$/i, '');
    if (!cleanSlug || /^readme$/i.test(cleanSlug) || /^index$/i.test(cleanSlug)) {
      return { name: 'docs' };
    }
    return { name: 'docs', slug: cleanSlug };
  }

  return { name: 'catalog' };
}

export function parseHashToRoute(rawHash: string): AppRoute {
  const hash = rawHash.replace(/^#\/?/, '').trim();
  const [routePart, queryPart] = hash.split('?');
  return matchRelativeRoute(routePart, queryPart);
}

export function parsePathToRoute(rawPathOrUrl: string, baseUrl?: string): AppRoute {
  const trimmed = (rawPathOrUrl || '').trim();
  if (!trimmed) {
    return { name: 'catalog' };
  }

  if (trimmed.startsWith('#')) {
    return parseHashToRoute(trimmed);
  }

  let pathWithQuery = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hash && parsed.hash.startsWith('#/')) {
        return parseHashToRoute(parsed.hash);
      }
      pathWithQuery = `${parsed.pathname}${parsed.search}`;
    } catch {
      // fall through
    }
  }

  const hashIdx = pathWithQuery.indexOf('#/');
  if (hashIdx >= 0) {
    return parseHashToRoute(pathWithQuery.slice(hashIdx));
  }

  const [beforeAnchorHash] = pathWithQuery.split('#');
  const [rawPathname, queryPart] = beforeAnchorHash.split('?');
  const normalizedBase = getAppBaseUrl(baseUrl);
  const baseWithoutTrailing = normalizedBase.replace(/\/+$/, '');

  let relPath = rawPathname;
  if (baseWithoutTrailing && baseWithoutTrailing !== '/') {
    if (relPath === baseWithoutTrailing || relPath === `${baseWithoutTrailing}/`) {
      relPath = '';
    } else if (relPath.startsWith(`${baseWithoutTrailing}/`)) {
      relPath = relPath.slice(baseWithoutTrailing.length + 1);
    }
  }

  return matchRelativeRoute(relPath, queryPart);
}

export function routeToRelativePath(route: AppRoute): string {
  switch (route.name) {
    case 'catalog':
      if (route.section === 'dashboard') return '?section=dashboard';
      if (route.section === 'catalog') return '?section=catalog';
      return '';
    case 'albums':
      return 'albumes';
    case 'album-detail':
      return `album/${encodeURIComponent(route.albumId)}`;
    case 'album-new':
      return 'album/nuevo';
    case 'album-edit':
      return `album/editar/${encodeURIComponent(route.albumId)}`;
    case 'song-detail':
      return `cancion/${encodeURIComponent(route.songId)}`;
    case 'song-new':
      return route.initialAlbumId
        ? `cancion/nueva?albumId=${encodeURIComponent(route.initialAlbumId)}`
        : 'cancion/nueva';
    case 'song-edit':
      return `cancion/editar/${encodeURIComponent(route.songId)}`;
    case 'songbook':
      return 'cancionero-atril';
    case 'audio-analyzer':
      return 'analizador-audio';
    case 'about':
      return 'acerca-de';
    case 'git-sync':
      return 'git-sync';
    case 'spotify-import':
      return 'importar-spotify';
    case 'video-visualizer':
      return route.songId
        ? `visualizador?song=${encodeURIComponent(route.songId)}`
        : 'visualizador';
    case 'scale-dictionary':
      return 'diccionario-escalas';
    case 'chord-dictionary':
      return 'diccionario-acordes';
    case 'docs': {
      const cleanSlug = (route.slug || '').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
      if (!cleanSlug || /^readme$/i.test(cleanSlug) || /^index$/i.test(cleanSlug)) {
        return 'fundamentos/';
      }
      return `fundamentos/${encodeURIComponent(cleanSlug)}/`;
    }
  }
}

export function routeToPath(route: AppRoute, baseUrl?: string): string {
  const base = getAppBaseUrl(baseUrl);
  const rel = routeToRelativePath(route);
  if (!rel) return base;
  return `${base}${rel}`;
}

export function routeToHash(route: AppRoute): string {
  const rel = routeToRelativePath(route);
  return rel ? `#/${rel}` : '#/';
}

function readWindowRoute(): AppRoute {
  if (typeof window === 'undefined') {
    return { name: 'catalog' };
  }
  if (window.location.hash && window.location.hash.startsWith('#/')) {
    return parseHashToRoute(window.location.hash);
  }
  return parsePathToRoute(`${window.location.pathname}${window.location.search}`);
}

export const NavigationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentRoute, setCurrentRoute] = useState<AppRoute>(() => readWindowRoute());
  const [navigationHistoryCount, setNavigationHistoryCount] = useState<number>(0);

  // Upgrade legacy hash URLs (#/cancion/...) silently to clean History API URLs on load
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash && window.location.hash.startsWith('#/')) {
      const route = parseHashToRoute(window.location.hash);
      const cleanPath = routeToPath(route);
      window.history.replaceState(null, '', cleanPath);
      setCurrentRoute(route);
    }
  }, []);

  useEffect(() => {
    const syncFromLocation = () => {
      if (window.location.hash && window.location.hash.startsWith('#/')) {
        const legacyRoute = parseHashToRoute(window.location.hash);
        const cleanPath = routeToPath(legacyRoute);
        window.history.replaceState(null, '', cleanPath);
        setCurrentRoute(legacyRoute);
        setNavigationHistoryCount((prev) => prev + 1);
        if (!(legacyRoute.name === 'catalog' && legacyRoute.section)) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        return;
      }

      const nextRoute = parsePathToRoute(`${window.location.pathname}${window.location.search}`);
      setCurrentRoute(nextRoute);
      setNavigationHistoryCount((prev) => prev + 1);
      if (!(nextRoute.name === 'catalog' && nextRoute.section)) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    };

    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);

    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  const navigate = useCallback((routeOrPath: AppRoute | string) => {
    const nextRoute =
      typeof routeOrPath === 'string'
        ? parsePathToRoute(routeOrPath)
        : routeOrPath;

    let anchorHash = '';
    if (typeof routeOrPath === 'string' && !routeOrPath.startsWith('#/')) {
      const hashPos = routeOrPath.indexOf('#');
      if (hashPos >= 0 && !routeOrPath.slice(hashPos).startsWith('#/')) {
        anchorHash = routeOrPath.slice(hashPos);
      }
    }

    const targetPath = `${routeToPath(nextRoute)}${anchorHash}`;
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;

    if (currentFull === targetPath) {
      setCurrentRoute(nextRoute);
    } else {
      window.history.pushState(null, '', targetPath);
      setCurrentRoute(nextRoute);
      setNavigationHistoryCount((prev) => prev + 1);
    }

    if (anchorHash) {
      const targetId = decodeURIComponent(anchorHash.slice(1));
      window.requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } else if (!(nextRoute.name === 'catalog' && nextRoute.section)) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, []);

  const goBack = useCallback((fallback?: AppRoute | string) => {
    if (navigationHistoryCount > 0) {
      window.history.back();
    } else if (fallback) {
      navigate(fallback);
    } else {
      navigate({ name: 'catalog' });
    }
  }, [navigationHistoryCount, navigate]);

  const value = useMemo(() => ({
    currentRoute,
    navigate,
    goBack,
    canGoBack: navigationHistoryCount > 0
  }), [currentRoute, navigate, goBack, navigationHistoryCount]);

  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
};

export function useAppNavigation() {
  const ctx = useContext(NavigationContext);
  if (!ctx) {
    throw new Error('useAppNavigation must be used within a NavigationProvider');
  }
  return ctx;
}
