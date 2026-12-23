import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import { useSongCatalog, CatalogScrollTarget } from '../hooks/useSongCatalog';
import { sortAlbumsByPublishedDesc } from '../utils/catalogSorting';
import { HeroSection } from '../components/HeroSection';
import { AlbumCard } from '../components/AlbumCard';
import { useStreamingAlbumDurations } from '../hooks/useStreamingAlbumDurations';
import { SongFilters } from '../components/SongFilters';
import { SongCard } from '../components/SongCard';
import { SongExpandedRow } from '../components/SongExpandedRow';
import { SongCompactView } from '../components/SongCompactView';
import { Disc, ArrowRight, Plus, Music2, BarChart3, BookOpen, CheckSquare, X } from 'lucide-react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { retryDynamicImport } from '../utils/lazyWithRetry';
import { useVisitorPreferences } from '../services/visitorPreferences';
import { useLocale } from '../context/LocaleContext';

const SongDashboard = lazy(() =>
  retryDynamicImport(() =>
    import('../components/SongDashboard').then((m) => ({ default: m.SongDashboard }))
  )
);

export interface CatalogPageProps {
  songs: Song[];
  albums: Album[];
  isAuthor: boolean;
  catalog: ReturnType<typeof useSongCatalog>;
  routeSection?: CatalogScrollTarget;
  onSelectSong: (song: Song) => void;
  onEditSong: (song: Song) => void;
  onDownloadMd: (song: Song) => void;
  onViewHistory: (song: Song) => void;
  onRenameSong: (song: Song) => void;
  onDeleteSong: (song: Song) => void;
  onOpenVisualizer: (song?: Song) => void;
  onOpenNewSong: () => void;
  onOpenNewAlbum: () => void;
  onSelectAlbum: (album: Album) => void;
  onEditAlbum: (album: Album) => void;
  onExploreAlbums: () => void;
  onOpenGitSync: () => void;
  onOpenSongbook: () => void;
  onOpenAuthModal: () => void;
  onAssignSongToAlbum?: (song: Song) => void;
  onBatchAssignToAlbum?: (songs: Song[]) => void;
}

export const CatalogPage: React.FC<CatalogPageProps> = ({
  songs,
  albums,
  isAuthor,
  catalog,
  routeSection,
  onSelectSong,
  onEditSong,
  onDownloadMd,
  onViewHistory,
  onRenameSong,
  onDeleteSong,
  onOpenVisualizer,
  onOpenNewSong,
  onOpenNewAlbum,
  onSelectAlbum,
  onEditAlbum,
  onExploreAlbums,
  onOpenGitSync,
  onOpenSongbook,
  onOpenAuthModal,
  onAssignSongToAlbum,
  onBatchAssignToAlbum
}) => {
  const {
    searchQuery,
    statusFilter,
    platformFilter,
    keyFilter,
    tagFilter,
    selectedTags,
    bpmRange,
    mediaFilter,
    sortBy,
    hasActiveFilters,
    viewMode,
    scrollRequest,
    setSearchQuery,
    setStatusFilter,
    setPlatformFilter,
    setKeyFilter,
    setTagFilter,
    toggleTag,
    clearTags,
    setBpmRange,
    setMediaFilter,
    setSortBy,
    setActiveNavTab,
    handleViewModeChange,
    handleNavSelect,
    clearScrollRequest,
    resetFilters,
    filteredSongs,
    availableKeys,
    availableTags,
    counts
  } = catalog;

  const orderedAlbums = useMemo(
    () => sortAlbumsByPublishedDesc(albums),
    [albums]
  );

  const featuredAlbums = useMemo(
    () => orderedAlbums.slice(0, 4),
    [orderedAlbums]
  );

  const featuredDurationOptions = useStreamingAlbumDurations(featuredAlbums, songs);

  const { isFavorite, toggleFavorite, favoriteCount } = useVisitorPreferences();
  const { t } = useLocale();
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [isBatchSelectMode, setIsBatchSelectMode] = useState(false);
  const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);

  const displayedSongs = useMemo(
    () => (favoritesOnly ? filteredSongs.filter((s) => isFavorite(s.id)) : filteredSongs),
    [favoritesOnly, filteredSongs, isFavorite]
  );

  const handlePickRandom = () => {
    const pool = displayedSongs.length > 0 ? displayedSongs : filteredSongs.length > 0 ? filteredSongs : songs;
    if (pool.length === 0) return;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    onSelectSong(picked);
  };

  const handleResetAllFilters = () => {
    setFavoritesOnly(false);
    resetFilters();
  };

  const selectedSongIdSet = useMemo(() => new Set(selectedSongIds), [selectedSongIds]);

  const selectedSongsList = useMemo(() => {
    const byId = new Map(songs.map((s) => [s.id, s]));
    return selectedSongIds
      .map((id) => byId.get(id))
      .filter((s): s is Song => Boolean(s));
  }, [songs, selectedSongIds]);

  const toggleSelectSong = (songId: string) => {
    setSelectedSongIds((prev) =>
      prev.includes(songId) ? prev.filter((id) => id !== songId) : [...prev, songId]
    );
  };

  const selectAllVisible = () => {
    const visibleIds = displayedSongs.map((s) => s.id);
    setSelectedSongIds((prev) => {
      const next = new Set(prev);
      visibleIds.forEach((id) => next.add(id));
      return Array.from(next);
    });
  };

  const toggleSelectAllVisible = () => {
    const allVisibleSelected =
      displayedSongs.length > 0 && displayedSongs.every((s) => selectedSongIdSet.has(s.id));
    if (allVisibleSelected) {
      const visibleSet = new Set(displayedSongs.map((s) => s.id));
      setSelectedSongIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      selectAllVisible();
    }
  };

  const exitBatchSelectMode = () => {
    setIsBatchSelectMode(false);
    setSelectedSongIds([]);
  };

  const lastHandledScrollKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const target: CatalogScrollTarget | null =
      scrollRequest?.target ??
      (routeSection && (routeSection !== 'dashboard' || isAuthor) ? routeSection : null);

    if (!target) return;
    if (target === 'dashboard' && !isAuthor) {
      clearScrollRequest();
      return;
    }

    const scrollKey = scrollRequest
      ? `req:${scrollRequest.nonce}:${scrollRequest.target}`
      : `route:${routeSection}`;

    if (lastHandledScrollKeyRef.current === scrollKey) return;

    if (target === 'dashboard') {
      setActiveNavTab('dashboard');
    }

    const targetId = target === 'dashboard' ? 'dashboard-section' : 'catalogo-section';

    const scrollToTarget = (): boolean => {
      const el = document.getElementById(targetId);
      if (!el) return false;
      lastHandledScrollKeyRef.current = scrollKey;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (scrollRequest) {
        clearScrollRequest();
      }
      return true;
    };

    if (scrollToTarget()) return;

    const observer = new MutationObserver(() => {
      if (scrollToTarget()) {
        observer.disconnect();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    const timeoutId = window.setTimeout(() => {
      observer.disconnect();
      if (scrollRequest) {
        clearScrollRequest();
      }
    }, 5000);

    return () => {
      observer.disconnect();
      window.clearTimeout(timeoutId);
    };
  }, [scrollRequest, routeSection, isAuthor, clearScrollRequest, setActiveNavTab]);

  return (
    <>
      {/* Split Hero Section */}
      <HeroSection
        songs={songs}
        albumCount={albums.length}
        onPlayFeatured={onSelectSong}
        onOpenGitModal={onOpenGitSync}
        onExploreCatalog={() => {
          const el = document.getElementById('catalogo-section');
          el?.scrollIntoView({ behavior: 'smooth' });
        }}
        onExploreAlbums={onExploreAlbums}
        onOpenNewSong={onOpenNewSong}
        isAuthor={isAuthor}
        onOpenAuthModal={onOpenAuthModal}
      />

      {/* Featured Albums Highlight Strip */}
      {albums.length > 0 && (
        <section className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]/60 py-10">
          <div className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-4 sm:px-6 lg:px-8 xl:px-12">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
              <div>
                <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-1 flex items-center gap-1.5">
                  <Disc className="w-3.5 h-3.5" />
                  <span>Agrupación por Álbum</span>
                </div>
                <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight">
                  Discografía & Álbumes de Estudio
                </h2>
              </div>

              <div className="flex items-center gap-3">
                {isAuthor && (
                  <button
                    onClick={onOpenNewAlbum}
                    className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuevo Álbum</span>
                  </button>
                )}
                <button
                  onClick={onExploreAlbums}
                  className="text-xs font-medium text-[var(--accent-primary)] hover:text-[var(--accent-hover)] transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>Ver discografía completa ({albums.length})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {featuredAlbums.map(album => (
                <AlbumCard
                  key={album.id}
                  album={album}
                  songs={songs}
                  streamingDurationOptions={featuredDurationOptions}
                  onSelect={onSelectAlbum}
                  onEdit={onEditAlbum}
                  isAuthor={isAuthor}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Catalog Section */}
      <section id="catalogo-section" className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-4 sm:px-6 lg:px-8 xl:px-12 py-8 sm:py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-1">
              {isAuthor ? t('catalog.adminHeading') : t('catalog.publicHeading')}
            </div>
            <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight">
              {isAuthor ? 'Archivo Completo de Composiciones' : 'Canciones Editadas'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
            <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">{displayedSongs.length}</span>
            <span>de {isAuthor ? songs.length : counts.published} temas visibles</span>
            {isAuthor && onBatchAssignToAlbum && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    if (isBatchSelectMode) exitBatchSelectMode();
                    else setIsBatchSelectMode(true);
                  }}
                  aria-pressed={isBatchSelectMode}
                  className={`inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer ${
                    isBatchSelectMode
                      ? 'text-[var(--accent-primary)] font-semibold'
                      : 'hover:text-[var(--accent-primary)]'
                  }`}
                  title="Activar selección múltiple para agregar canciones en lote a un disco"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>{isBatchSelectMode ? 'Salir de selección en lote' : 'Selección en lote'}</span>
                </button>
              </>
            )}
            {isAuthor && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  onClick={() => handleNavSelect('dashboard')}
                  className="hover:text-[var(--accent-primary)] transition-colors flex items-center gap-1 cursor-pointer font-medium"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>Ver gráficos</span>
                </button>
              </>
            )}
            <span aria-hidden="true">·</span>
            <button
              onClick={onOpenSongbook}
              className="hover:text-[var(--accent-primary)] transition-colors flex items-center gap-1.5 cursor-pointer font-medium"
              title="Generar Cancionero imprimible (PDF) listo para atril"
            >
              <BookOpen className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Cancionero PDF (Atril)</span>
            </button>
          </div>
        </div>

        {/* Search and Segmented Filter Controls */}
        <SongFilters
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          statusFilter={statusFilter}
          onStatusChange={(status) => {
            setStatusFilter(status);
            if (status === 'all') setActiveNavTab('all');
            if (status === 'published') setActiveNavTab('published');
            if (status === 'draft') setActiveNavTab('drafts');
            if (status === 'private') setActiveNavTab('private');
          }}
          platformFilter={platformFilter}
          onPlatformChange={setPlatformFilter}
          keyFilter={keyFilter}
          onKeyChange={setKeyFilter}
          availableKeys={availableKeys}
          bpmRange={bpmRange}
          onBpmRangeChange={setBpmRange}
          mediaFilter={mediaFilter}
          onMediaFilterChange={setMediaFilter}
          sortBy={sortBy}
          onSortByChange={setSortBy}
          tagFilter={tagFilter}
          onTagChange={setTagFilter}
          selectedTags={selectedTags}
          onToggleTag={toggleTag}
          onClearTags={clearTags}
          availableTags={availableTags}
          hasActiveFilters={hasActiveFilters || favoritesOnly}
          onResetFilters={handleResetAllFilters}
          counts={counts}
          isAuthor={isAuthor}
          onOpenAuthModal={onOpenAuthModal}
          viewMode={viewMode}
          onViewModeChange={handleViewModeChange}
          filteredCount={displayedSongs.length}
          favoritesOnly={favoritesOnly}
          onToggleFavoritesOnly={() => setFavoritesOnly((prev) => !prev)}
          favoriteCount={favoriteCount}
          onPickRandom={songs.length > 0 ? handlePickRandom : undefined}
        />

        {/* Batch Selection Action Bar */}
        {isAuthor && isBatchSelectMode && onBatchAssignToAlbum && (
          <div className="mb-5 p-3.5 rounded-xl bg-[var(--accent-subtle)]/70 border border-[var(--accent-border)] flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <CheckSquare className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <span className="font-semibold text-[var(--text-primary)]">
                {selectedSongsList.length === 0
                  ? 'Marca una o varias canciones del catálogo'
                  : `${selectedSongsList.length} ${selectedSongsList.length === 1 ? 'canción seleccionada' : 'canciones seleccionadas'}`}
              </span>
              {displayedSongs.length > 0 && (
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="text-[var(--accent-primary)] hover:underline font-medium cursor-pointer"
                >
                  Seleccionar visibles ({displayedSongs.length})
                </button>
              )}
              {selectedSongsList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSongIds([])}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onBatchAssignToAlbum(selectedSongsList)}
                disabled={selectedSongsList.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer shadow-xs"
              >
                <Disc className="w-3.5 h-3.5" />
                <span>Agregar a un disco...</span>
              </button>
              <button
                type="button"
                onClick={exitBatchSelectMode}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            </div>
          </div>
        )}

        {/* Song Catalog Views */}
        {displayedSongs.length > 0 ? (
          <>
            {viewMode === 'grid' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 3xl:grid-cols-6 gap-5 sm:gap-6">
                {displayedSongs.map((song) => (
                  <SongCard
                    key={song.id}
                    song={song}
                    albums={albums}
                    onSelect={onSelectSong}
                    onSelectAlbum={onSelectAlbum}
                    onEdit={onEditSong}
                    onDownloadMd={onDownloadMd}
                    isAuthor={isAuthor}
                    onViewHistory={onViewHistory}
                    onSelectTag={toggleTag}
                    selectedTags={selectedTags}
                    onRenameFile={onRenameSong}
                    onDelete={onDeleteSong}
                    onOpenVisualizer={onOpenVisualizer}
                    onAssignToAlbum={onAssignSongToAlbum}
                    selectionMode={isAuthor && isBatchSelectMode}
                    isSelected={selectedSongIdSet.has(song.id)}
                    onToggleSelect={toggleSelectSong}
                    isFavorite={isFavorite(song.id)}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}
              </div>
            )}

            {viewMode === 'expanded' && (
              <div className="flex flex-col gap-4">
                {displayedSongs.map((song) => (
                  <SongExpandedRow
                    key={song.id}
                    song={song}
                    albums={albums}
                    onSelect={onSelectSong}
                    onSelectAlbum={onSelectAlbum}
                    onEdit={onEditSong}
                    onDownloadMd={onDownloadMd}
                    isAuthor={isAuthor}
                    onViewHistory={onViewHistory}
                    onSelectTag={toggleTag}
                    selectedTags={selectedTags}
                    onRenameFile={onRenameSong}
                    onDelete={onDeleteSong}
                    onOpenVisualizer={onOpenVisualizer}
                    onAssignToAlbum={onAssignSongToAlbum}
                    selectionMode={isAuthor && isBatchSelectMode}
                    isSelected={selectedSongIdSet.has(song.id)}
                    onToggleSelect={toggleSelectSong}
                    isFavorite={isFavorite(song.id)}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}
              </div>
            )}

            {viewMode === 'compact' && (
              <SongCompactView
                songs={displayedSongs}
                albums={albums}
                onSelect={onSelectSong}
                onSelectAlbum={onSelectAlbum}
                onEdit={onEditSong}
                onDownloadMd={onDownloadMd}
                isAuthor={isAuthor}
                onViewHistory={onViewHistory}
                onRenameFile={onRenameSong}
                onDelete={onDeleteSong}
                onAssignToAlbum={onAssignSongToAlbum}
                selectionMode={isAuthor && isBatchSelectMode}
                selectedSongIds={selectedSongIdSet}
                onToggleSelect={toggleSelectSong}
                onToggleSelectAll={toggleSelectAllVisible}
                isFavorite={isFavorite}
                onToggleFavorite={toggleFavorite}
              />
            )}
          </>
        ) : (
          <div className="p-12 text-center rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] max-w-lg mx-auto my-8 shadow-sm">
            <div className="w-12 h-12 rounded-full bg-[var(--bg-surface-subtle)] mx-auto flex items-center justify-center text-[var(--text-muted)] mb-4">
              <Music2 className="w-6 h-6" />
            </div>
            <h3 className="font-serif text-lg font-semibold text-[var(--text-primary)] mb-2">
              {favoritesOnly ? 'Aún no tienes canciones favoritas en este filtro' : 'No se encontraron canciones'}
            </h3>
            <p className="text-xs text-[var(--text-muted)] mb-6">
              {favoritesOnly
                ? 'Pulsa el icono del corazón en cualquier canción para guardarla en tu lista local sin necesidad de iniciar sesión.'
                : 'No hay temas que coincidan con los filtros seleccionados o el término de búsqueda actual.'}
            </p>
            <div className="flex justify-center gap-3">
              <button
                onClick={handleResetAllFilters}
                className="px-4 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--border-medium)] transition-colors cursor-pointer"
              >
                Restablecer filtros
              </button>
              {isAuthor && (
                <button
                  onClick={onOpenNewSong}
                  className="px-4 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer"
                >
                  Crear nueva canción
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Recharts Data Visualization Dashboard Section (Exclusively for Author) */}
      {isAuthor && (
        <ErrorBoundary
          compact
          title="No se pudo cargar la analítica musical"
        >
          <Suspense
            fallback={
              <section
                id="dashboard-section"
                className="max-w-[1920px] 3xl:max-w-[2560px] 4xl:max-w-[3200px] w-full mx-auto px-4 sm:px-6 lg:px-8 xl:px-12 py-12 border-t border-[var(--border-subtle)]"
              >
                <div className="h-40 flex items-center justify-center text-xs text-[var(--text-muted)] font-mono">
                  Cargando analítica musical...
                </div>
              </section>
            }
          >
            <SongDashboard
              songs={songs}
              isAuthor={isAuthor}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  );
};
