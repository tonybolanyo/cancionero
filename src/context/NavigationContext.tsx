import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getAppBaseUrl } from '../utils/appUrl';
import { ConfirmDialog } from '../components/modals/ConfirmDialog';

export type AppRoute =
  | { name: 'catalog'; section?: 'catalog' | 'dashboard' }
  | { name: 'albums' }
  | { name: 'album-detail'; albumId: string }
  | { name: 'album-new' }
  | { name: 'album-edit'; albumId: string }
  | { name: 'song-detail'; songId: string }
  | { name: 'song-new'; initialAlbumId?: string }
  | { name: 'song-edit'; songId: string; initialTab?: 'lyrics' | 'audio' | 'lrc' | 'metadata' }
  | { name: 'songbook' }
  | { name: 'audio-analyzer' }
  | { name: 'about' }
  | { name: 'git-sync' }
  | { name: 'spotify-import' }
  | { name: 'video-visualizer'; songId?: string }
  | { name: 'scale-dictionary' }
  | { name: 'chord-dictionary' }
  | { name: 'algorithm-lab'; songId?: string; mode?: 'new' | 'song' }
  | { name: 'looper-guide'; songId?: string }
  | { name: 'docs'; slug?: string }
  | { name: 'author-guide' }
  | { name: 'setup-wizard' };

export interface NavigateOptions {
  replace?: boolean;
  skipGuard?: boolean;
}

export interface NavigationGuardOptions {
  onSaveAndContinue?: () => Promise<boolean> | boolean;
}

interface NavigationContextType {
  currentRoute: AppRoute;
  previousRoute: AppRoute | null;
  navigate: (routeOrPath: AppRoute | string, options?: NavigateOptions) => void;
  goBack: (fallback?: AppRoute | string) => void;
  goToCatalog: () => void;
  canGoBack: boolean;
  registerNavigationGuard: (
    id: string,
    isDirtyFn: () => boolean,
    options?: NavigationGuardOptions
  ) => () => void;
}

const NavigationContext = createContext<NavigationContextType | undefined>(undefined);

export const HISTORY_STATE_IDX_KEY = '__cancioneroHistoryIdx';

export function readHistoryStateIndex(state: unknown): number | null {
  if (!state || typeof state !== 'object') return null;
  const raw = (state as Record<string, unknown>)[HISTORY_STATE_IDX_KEY];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return null;
}

export function buildHistoryStateWithIndex(existingState: unknown, idx: number): Record<string, unknown> {
  const base =
    existingState && typeof existingState === 'object' && !Array.isArray(existingState)
      ? (existingState as Record<string, unknown>)
      : {};
  return {
    ...base,
    [HISTORY_STATE_IDX_KEY]: idx
  };
}

export function shouldPopToCatalog(canGoBack: boolean, previousRoute: AppRoute | null): boolean {
  return Boolean(canGoBack && previousRoute && previousRoute.name === 'catalog');
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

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
        return { name: 'song-detail', songId: safeDecodeURIComponent(legacySong) };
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
    return { name: 'album-edit', albumId: safeDecodeURIComponent(albumEditMatch[1]) };
  }

  const albumDetailMatch = path.match(/^album\/([^/]+)$/);
  if (albumDetailMatch) {
    return { name: 'album-detail', albumId: safeDecodeURIComponent(albumDetailMatch[1]) };
  }

  if (path === 'cancion/nueva') {
    const params = new URLSearchParams(queryPart || '');
    const albumId = params.get('albumId') || undefined;
    return { name: 'song-new', initialAlbumId: albumId };
  }

  const songEditMatch = path.match(/^cancion\/editar\/([^/]+)$/);
  if (songEditMatch) {
    const params = new URLSearchParams(queryPart || '');
    const rawTab = params.get('tab');
    const initialTab =
      rawTab === 'lyrics' || rawTab === 'audio' || rawTab === 'lrc' || rawTab === 'metadata'
        ? rawTab
        : undefined;
    return {
      name: 'song-edit',
      songId: safeDecodeURIComponent(songEditMatch[1]),
      ...(initialTab ? { initialTab } : {})
    };
  }

  const songDetailMatch = path.match(/^(?:cancion|song)\/([^/]+)$/);
  if (songDetailMatch) {
    return { name: 'song-detail', songId: safeDecodeURIComponent(songDetailMatch[1]) };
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

  if (path === 'guia-looper' || path === 'looper' || path === 'tutorial-looper') {
    const params = new URLSearchParams(queryPart || '');
    const songId = params.get('song') || undefined;
    return { name: 'looper-guide', songId };
  }

  if (
    path === 'laboratorio-algoritmos' ||
    path === 'laboratorio' ||
    path === 'lab' ||
    path === 'curso-dsp'
  ) {
    const params = new URLSearchParams(queryPart || '');
    const songId = params.get('song') || undefined;
    const rawMode = params.get('mode');
    const mode: 'new' | 'song' | undefined =
      rawMode === 'new' ? 'new' : songId ? 'song' : undefined;
    return { name: 'algorithm-lab', songId, mode };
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
    const cleanSlug = safeDecodeURIComponent(docsMatch[1]).replace(/\.md$/i, '');
    if (!cleanSlug || /^readme$/i.test(cleanSlug) || /^index$/i.test(cleanSlug)) {
      return { name: 'docs' };
    }
    return { name: 'docs', slug: cleanSlug };
  }

  if (
    path === 'guia-autor' ||
    path === 'ayuda-autor' ||
    path === 'ayuda' ||
    path === 'guia-codificacion' ||
    path === 'guia'
  ) {
    return { name: 'author-guide' };
  }

  if (
    path === 'configuracion' ||
    path === 'asistente-configuracion' ||
    path === 'setup' ||
    path === 'wizard'
  ) {
    return { name: 'setup-wizard' };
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
    case 'song-edit': {
      const base = `cancion/editar/${encodeURIComponent(route.songId)}`;
      return route.initialTab && route.initialTab !== 'lyrics'
        ? `${base}?tab=${encodeURIComponent(route.initialTab)}`
        : base;
    }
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
    case 'algorithm-lab': {
      const params = new URLSearchParams();
      if (route.songId) params.set('song', route.songId);
      if (route.mode === 'new' && !route.songId) params.set('mode', 'new');
      const qs = params.toString();
      return qs ? `laboratorio-algoritmos?${qs}` : 'laboratorio-algoritmos';
    }
    case 'looper-guide':
      return route.songId
        ? `guia-looper?song=${encodeURIComponent(route.songId)}`
        : 'guia-looper';
    case 'docs': {
      const cleanSlug = (route.slug || '').replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
      if (!cleanSlug || /^readme$/i.test(cleanSlug) || /^index$/i.test(cleanSlug)) {
        return 'fundamentos/';
      }
      return `fundamentos/${encodeURIComponent(cleanSlug)}/`;
    }
    case 'author-guide':
      return 'guia-autor';
    case 'setup-wizard':
      return 'configuracion';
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
  const [historyIndex, setHistoryIndex] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    return readHistoryStateIndex(window.history.state) ?? 0;
  });

  const historyIdxRef = useRef<number>(historyIndex);
  const availableBackStepsRef = useRef<number>(historyIndex);
  const historyStackRef = useRef<AppRoute[]>([]);
  if (historyStackRef.current.length === 0) {
    historyStackRef.current[historyIdxRef.current] = currentRoute;
  }

  const guardsRef = useRef<
    Map<string, { isDirty: () => boolean; onSaveAndContinue?: () => Promise<boolean> | boolean }>
  >(new Map());
  const skipNextPopGuardRef = useRef(false);
  const committedStateRef = useRef<unknown>(
    typeof window !== 'undefined' ? window.history.state : null
  );
  const committedPathRef = useRef<string>(
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}${window.location.hash}`
      : '/'
  );
  const pendingNavActionRef = useRef<(() => void) | null>(null);
  const [isLeaveConfirmOpen, setIsLeaveConfirmOpen] = useState(false);
  const [canSaveAndLeave, setCanSaveAndLeave] = useState(false);
  const [isSavingAndLeaving, setIsSavingAndLeaving] = useState(false);

  const registerNavigationGuard = useCallback(
    (id: string, isDirtyFn: () => boolean, options?: NavigationGuardOptions) => {
      guardsRef.current.set(id, {
        isDirty: isDirtyFn,
        onSaveAndContinue: options?.onSaveAndContinue
      });
      return () => {
        guardsRef.current.delete(id);
      };
    },
    []
  );

  const hasActiveDirtyGuard = useCallback((): boolean => {
    for (const guard of guardsRef.current.values()) {
      try {
        if (guard.isDirty()) return true;
      } catch {
        // Ignore broken guard callback
      }
    }
    return false;
  }, []);

  const getActiveDirtySaveHandler = useCallback((): (() => Promise<boolean> | boolean) | null => {
    for (const guard of guardsRef.current.values()) {
      try {
        if (guard.isDirty() && guard.onSaveAndContinue) {
          return guard.onSaveAndContinue;
        }
      } catch {
        // Ignore broken guard callback
      }
    }
    return null;
  }, []);

  const syncCommittedLocation = useCallback(() => {
    if (typeof window === 'undefined') return;
    committedStateRef.current = window.history.state;
    committedPathRef.current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  }, []);

  const requestGuardedLeave = useCallback(
    (proceed: () => void) => {
      pendingNavActionRef.current = proceed;
      setCanSaveAndLeave(Boolean(getActiveDirtySaveHandler()));
      setIsLeaveConfirmOpen(true);
    },
    [getActiveDirtySaveHandler]
  );

  const handleConfirmLeave = useCallback(() => {
    if (isSavingAndLeaving) return;
    const action = pendingNavActionRef.current;
    pendingNavActionRef.current = null;
    setIsLeaveConfirmOpen(false);
    setCanSaveAndLeave(false);
    action?.();
  }, [isSavingAndLeaving]);

  const handleCancelLeave = useCallback(() => {
    if (isSavingAndLeaving) return;
    pendingNavActionRef.current = null;
    setIsLeaveConfirmOpen(false);
    setCanSaveAndLeave(false);
  }, [isSavingAndLeaving]);

  const handleSaveAndLeave = useCallback(async () => {
    if (isSavingAndLeaving) return;
    const saveHandler = getActiveDirtySaveHandler();
    if (!saveHandler) {
      handleCancelLeave();
      return;
    }

    const action = pendingNavActionRef.current;
    setIsSavingAndLeaving(true);
    try {
      const saved = await saveHandler();
      pendingNavActionRef.current = null;
      setIsLeaveConfirmOpen(false);
      setCanSaveAndLeave(false);
      if (saved) {
        action?.();
      }
    } finally {
      setIsSavingAndLeaving(false);
    }
  }, [isSavingAndLeaving, getActiveDirtySaveHandler, handleCancelLeave]);

  // Warn before closing/reloading browser tab when an editor has unsaved changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasActiveDirtyGuard()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasActiveDirtyGuard]);

  // Ensure initial history entry carries __cancioneroHistoryIdx and upgrade legacy hash URLs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const existingIdx = readHistoryStateIndex(window.history.state);
    const resolvedIdx = existingIdx ?? 0;
    historyIdxRef.current = resolvedIdx;
    availableBackStepsRef.current = resolvedIdx;
    setHistoryIndex(resolvedIdx);

    if (window.location.hash && window.location.hash.startsWith('#/')) {
      const route = parseHashToRoute(window.location.hash);
      const cleanPath = routeToPath(route);
      window.history.replaceState(
        buildHistoryStateWithIndex(window.history.state, resolvedIdx),
        '',
        cleanPath
      );
      historyStackRef.current[resolvedIdx] = route;
      setCurrentRoute(route);
    } else if (existingIdx === null) {
      const initialRoute = readWindowRoute();
      window.history.replaceState(
        buildHistoryStateWithIndex(window.history.state, resolvedIdx),
        '',
        `${window.location.pathname}${window.location.search}${window.location.hash}`
      );
      historyStackRef.current[resolvedIdx] = initialRoute;
    }
    syncCommittedLocation();
  }, [syncCommittedLocation]);

  useEffect(() => {
    const syncFromLocation = (event: PopStateEvent | HashChangeEvent) => {
      // In-page anchor hash changes (without #/ route prefix) should not corrupt historyIndex
      if (event.type === 'hashchange' && window.location.hash && !window.location.hash.startsWith('#/')) {
        return;
      }

      if (event.type === 'popstate') {
        if (skipNextPopGuardRef.current) {
          skipNextPopGuardRef.current = false;
        } else if (hasActiveDirtyGuard()) {
          // Restore current committed URL without triggering route unmount, then prompt user
          const targetFullPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          if (targetFullPath !== committedPathRef.current) {
            window.history.pushState(committedStateRef.current, '', committedPathRef.current);
            requestGuardedLeave(() => {
              skipNextPopGuardRef.current = true;
              window.history.back();
            });
            return;
          }
        }
      }

      if (window.location.hash && window.location.hash.startsWith('#/')) {
        const legacyRoute = parseHashToRoute(window.location.hash);
        const cleanPath = routeToPath(legacyRoute);
        const stateIdx = readHistoryStateIndex(window.history.state);
        const nextIdx = stateIdx ?? historyIdxRef.current;
        window.history.replaceState(
          buildHistoryStateWithIndex(window.history.state, nextIdx),
          '',
          cleanPath
        );
        historyIdxRef.current = nextIdx;
        availableBackStepsRef.current = nextIdx;
        historyStackRef.current[nextIdx] = legacyRoute;
        setHistoryIndex(nextIdx);
        setCurrentRoute(legacyRoute);
        syncCommittedLocation();
        if (!(legacyRoute.name === 'catalog' && legacyRoute.section)) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        return;
      }

      const nextRoute = parsePathToRoute(`${window.location.pathname}${window.location.search}`);
      const popState = event instanceof PopStateEvent ? event.state : window.history.state;
      const stateIdx = readHistoryStateIndex(popState);
      const nextIdx = stateIdx !== null ? stateIdx : 0;

      historyIdxRef.current = nextIdx;
      availableBackStepsRef.current = nextIdx;
      historyStackRef.current[nextIdx] = nextRoute;
      setHistoryIndex(nextIdx);
      setCurrentRoute(nextRoute);
      syncCommittedLocation();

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
  }, [hasActiveDirtyGuard, requestGuardedLeave, syncCommittedLocation]);

  const performNavigate = useCallback((routeOrPath: AppRoute | string, options?: NavigateOptions) => {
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

    if (options?.replace) {
      const idx = historyIdxRef.current;
      window.history.replaceState(
        buildHistoryStateWithIndex(window.history.state, idx),
        '',
        targetPath
      );
      historyStackRef.current[idx] = nextRoute;
      availableBackStepsRef.current = idx;
      setCurrentRoute(nextRoute);
    } else if (currentFull === targetPath) {
      historyStackRef.current[historyIdxRef.current] = nextRoute;
      setCurrentRoute(nextRoute);
    } else {
      const nextIdx = historyIdxRef.current + 1;
      window.history.pushState(
        buildHistoryStateWithIndex(null, nextIdx),
        '',
        targetPath
      );
      historyIdxRef.current = nextIdx;
      availableBackStepsRef.current = nextIdx;
      historyStackRef.current = [...historyStackRef.current.slice(0, nextIdx), nextRoute];
      setHistoryIndex(nextIdx);
      setCurrentRoute(nextRoute);
    }

    syncCommittedLocation();

    if (anchorHash) {
      const targetId = safeDecodeURIComponent(anchorHash.slice(1));
      window.requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } else if (!(nextRoute.name === 'catalog' && nextRoute.section)) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [syncCommittedLocation]);

  const navigate = useCallback((routeOrPath: AppRoute | string, options?: NavigateOptions) => {
    const nextRoute =
      typeof routeOrPath === 'string'
        ? parsePathToRoute(routeOrPath)
        : routeOrPath;
    const currentBasePath = routeToPath(currentRoute);
    const nextBasePath = routeToPath(nextRoute);

    if (!options?.skipGuard && currentBasePath !== nextBasePath && hasActiveDirtyGuard()) {
      requestGuardedLeave(() => {
        performNavigate(routeOrPath, options);
      });
      return;
    }

    performNavigate(routeOrPath, options);
  }, [currentRoute, hasActiveDirtyGuard, performNavigate, requestGuardedLeave]);

  const performGoBack = useCallback((fallback?: AppRoute | string) => {
    if (historyIdxRef.current > 0 && availableBackStepsRef.current > 0) {
      availableBackStepsRef.current -= 1;
      skipNextPopGuardRef.current = true;
      window.history.back();
    } else if (fallback) {
      performNavigate(fallback, { replace: true });
    } else {
      performNavigate({ name: 'catalog' }, { replace: true });
    }
  }, [performNavigate]);

  const goBack = useCallback((fallback?: AppRoute | string) => {
    if (hasActiveDirtyGuard()) {
      requestGuardedLeave(() => {
        performGoBack(fallback);
      });
      return;
    }
    performGoBack(fallback);
  }, [hasActiveDirtyGuard, performGoBack, requestGuardedLeave]);

  const previousRoute = useMemo<AppRoute | null>(() => {
    if (historyIndex <= 0) return null;
    return historyStackRef.current[historyIndex - 1] ?? null;
  }, [historyIndex, currentRoute]);

  const performGoToCatalog = useCallback(() => {
    if (shouldPopToCatalog(historyIdxRef.current > 0 && availableBackStepsRef.current > 0, previousRoute)) {
      availableBackStepsRef.current -= 1;
      skipNextPopGuardRef.current = true;
      window.history.back();
      return;
    }
    performNavigate({ name: 'catalog' });
  }, [previousRoute, performNavigate]);

  const goToCatalog = useCallback(() => {
    if (hasActiveDirtyGuard()) {
      requestGuardedLeave(() => {
        performGoToCatalog();
      });
      return;
    }
    performGoToCatalog();
  }, [hasActiveDirtyGuard, performGoToCatalog, requestGuardedLeave]);

  const value = useMemo(() => ({
    currentRoute,
    previousRoute,
    navigate,
    goBack,
    goToCatalog,
    canGoBack: historyIndex > 0,
    registerNavigationGuard
  }), [currentRoute, previousRoute, navigate, goBack, goToCatalog, historyIndex, registerNavigationGuard]);

  return (
    <NavigationContext.Provider value={value}>
      {children}
      <ConfirmDialog
        isOpen={isLeaveConfirmOpen}
        title="Cambios sin guardar"
        message={
          canSaveAndLeave
            ? 'Tienes modificaciones sin guardar en este editor. Puedes guardar antes de salir o descartar los cambios recientes.'
            : 'Tienes modificaciones sin guardar en este editor. Si sales ahora, se perderán los cambios recientes.'
        }
        confirmLabel="Descartar cambios"
        cancelLabel="Seguir editando"
        extraActionLabel={canSaveAndLeave ? 'Guardar y salir' : undefined}
        onExtraAction={canSaveAndLeave ? handleSaveAndLeave : undefined}
        isProcessing={isSavingAndLeaving}
        variant="warning"
        onConfirm={handleConfirmLeave}
        onCancel={handleCancelLeave}
      />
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
