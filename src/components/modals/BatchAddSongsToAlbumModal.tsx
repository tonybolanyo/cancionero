import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Disc,
  Music,
  Search,
  Square,
  X,
  Check,
  Clock
} from 'lucide-react';
import { Song } from '../../types/song';
import { Album } from '../../types/album';
import { AccessibleModal } from './AccessibleModal';
import { resolveSongListMetadata } from '../../utils/songListMetadata';
import { formatYearMonth } from '../../utils/releaseDate';

export interface BatchAddSongsToAlbumModalProps {
  isOpen: boolean;
  onClose: () => void;
  albumTitle: string;
  albumId?: string;
  songs: Song[];
  albums: Album[];
  excludedSongIds: string[];
  onConfirmAdd: (selectedSongs: Song[]) => Promise<void> | void;
}

type BatchSongFilter = 'unassigned' | 'all' | 'published' | 'draft';

export const BatchAddSongsToAlbumModal: React.FC<BatchAddSongsToAlbumModalProps> = ({
  isOpen,
  onClose,
  albumTitle,
  albumId,
  songs,
  albums,
  excludedSongIds,
  onConfirmAdd
}) => {
  const titleId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<BatchSongFilter>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const excludedSet = useMemo(() => new Set(excludedSongIds), [excludedSongIds]);

  const availableSongs = useMemo(
    () => songs.filter((s) => !excludedSet.has(s.id)),
    [songs, excludedSet]
  );

  const songMetaMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveSongListMetadata>>();
    for (const song of availableSongs) {
      map.set(song.id, resolveSongListMetadata(song, albums));
    }
    return map;
  }, [availableSongs, albums]);

  const unassignedCount = useMemo(
    () =>
      availableSongs.filter((s) => {
        const meta = songMetaMap.get(s.id);
        return !meta?.albumId;
      }).length,
    [availableSongs, songMetaMap]
  );

  // Reset state whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setSelectedIds([]);
    setIsSubmitting(false);
    setFilterMode(unassignedCount > 0 ? 'unassigned' : 'all');
  }, [isOpen, unassignedCount]);

  const filteredSongs = useMemo(() => {
    const q = searchQuery
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    return availableSongs.filter((song) => {
      const meta = songMetaMap.get(song.id);
      if (filterMode === 'unassigned' && meta?.albumId) return false;
      if (filterMode === 'published' && song.status !== 'published') return false;
      if (filterMode === 'draft' && song.status === 'published') return false;

      if (!q) return true;

      const haystack = [
        song.title,
        song.key,
        song.genre,
        String(song.year || ''),
        meta?.albumTitle || '',
        ...(song.tags || [])
      ]
        .join(' ')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

      return haystack.includes(q);
    });
  }, [availableSongs, songMetaMap, filterMode, searchQuery]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toggleSong = (songId: string) => {
    setSelectedIds((prev) =>
      prev.includes(songId) ? prev.filter((id) => id !== songId) : [...prev, songId]
    );
  };

  const handleSelectAllVisible = () => {
    const visibleIds = filteredSongs.map((s) => s.id);
    setSelectedIds((prev) => {
      const set = new Set(prev);
      visibleIds.forEach((id) => set.add(id));
      return Array.from(set);
    });
  };

  const handleClearSelection = () => {
    setSelectedIds([]);
  };

  const selectedOtherAlbumCount = useMemo(() => {
    return selectedIds.filter((id) => {
      const meta = songMetaMap.get(id);
      return meta?.albumId && meta.albumId !== albumId;
    }).length;
  }, [selectedIds, songMetaMap, albumId]);

  const handleSubmit = async () => {
    if (selectedIds.length === 0 || isSubmitting) return;
    const byId = new Map(availableSongs.map((s) => [s.id, s]));
    const orderedSelection = selectedIds
      .map((id) => byId.get(id))
      .filter((s): s is Song => Boolean(s));

    if (orderedSelection.length === 0) return;

    setIsSubmitting(true);
    try {
      await onConfirmAdd(orderedSelection);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId={titleId}
      initialFocusRef={searchInputRef}
      panelClassName="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--modal-shadow)] text-[var(--text-primary)] overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 bg-[var(--bg-surface)]">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] flex items-center justify-center shrink-0 mt-0.5">
            <Disc className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
              Añadir canciones en lote a &ldquo;{albumTitle || 'Álbum'}&rdquo;
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Marca varias canciones del catálogo para incorporarlas de una sola vez al listado de pistas.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer shrink-0"
          aria-label="Cerrar selector en lote"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Search & Filters */}
      <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título, tonalidad, género o #etiqueta..."
            className="w-full pl-9 pr-8 py-2 text-xs rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Limpiar búsqueda"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'unassigned', label: `Sin disco (${unassignedCount})` },
              { id: 'all', label: `Todas (${availableSongs.length})` },
              { id: 'published', label: 'Publicadas' },
              { id: 'draft', label: 'Borradores / Inéditas' }
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  filterMode === tab.id
                    ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            {filteredSongs.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAllVisible}
                className="text-[var(--accent-primary)] hover:underline font-medium cursor-pointer"
              >
                Marcar visibles ({filteredSongs.length})
              </button>
            )}
            {selectedIds.length > 0 && (
              <>
                <span aria-hidden="true" className="text-[var(--border-medium)]">·</span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Limpiar ({selectedIds.length})
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Song Checklist */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)] min-h-[240px]">
        {availableSongs.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)]">
            <Music className="w-7 h-7 mx-auto mb-2 opacity-50" />
            <p className="font-medium text-[var(--text-secondary)]">
              Todas las canciones del catálogo ya están en este disco.
            </p>
          </div>
        ) : filteredSongs.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)] space-y-2">
            <p>No hay canciones que coincidan con el filtro o la búsqueda.</p>
            {filterMode !== 'all' && (
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className="text-[var(--accent-primary)] hover:underline font-medium cursor-pointer"
              >
                Ver todas las disponibles ({availableSongs.length})
              </button>
            )}
          </div>
        ) : (
          filteredSongs.map((song) => {
            const isChecked = selectedSet.has(song.id);
            const meta = songMetaMap.get(song.id);
            const otherAlbumTitle =
              meta?.albumId && meta.albumId !== albumId ? meta.albumTitle : undefined;
            const selectionIndex = isChecked ? selectedIds.indexOf(song.id) + 1 : null;

            return (
              <button
                key={song.id}
                type="button"
                onClick={() => toggleSong(song.id)}
                aria-pressed={isChecked}
                className={`w-full text-left px-5 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  isChecked
                    ? 'bg-[var(--accent-subtle)]/60 hover:bg-[var(--accent-subtle)]'
                    : 'bg-[var(--bg-modal)] hover:bg-[var(--bg-surface-elevated)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="shrink-0 text-[var(--accent-primary)]">
                    {isChecked ? (
                      <CheckSquare className="w-4 h-4" />
                    ) : (
                      <Square className="w-4 h-4 text-[var(--text-muted)]" />
                    )}
                  </span>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate">
                        {song.title}
                      </span>
                      {song.key && (
                        <span className="text-[11px] font-mono text-[var(--text-muted)]">
                          [{song.key}]
                        </span>
                      )}
                      {song.status !== 'published' && (
                        <span className="text-[10px] font-mono text-[var(--text-muted)]">
                          · {song.status === 'draft' ? 'Borrador' : 'Inédita'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)] mt-0.5">
                      <span>{formatYearMonth(song.year, song.month, 'short')}</span>
                      {song.genre && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{song.genre}</span>
                        </>
                      )}
                      {otherAlbumTitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Actualmente en: {otherAlbumTitle}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {meta?.duration && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                      <Clock className="w-3 h-3" />
                      <span>{meta.duration}</span>
                    </span>
                  )}
                  {selectionIndex !== null && (
                    <span className="w-5 h-5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-text)] text-[10px] font-mono font-bold flex items-center justify-center">
                      {selectionIndex}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-[var(--text-muted)]">
          {selectedIds.length === 0 ? (
            <span>Selecciona al menos una canción para añadirla al disco.</span>
          ) : (
            <span>
              <strong className="text-[var(--text-primary)]">{selectedIds.length}</strong>{' '}
              {selectedIds.length === 1 ? 'canción seleccionada' : 'canciones seleccionadas'}
              {selectedOtherAlbumCount > 0 && (
                <span className="text-amber-600 dark:text-amber-400 ml-1.5">
                  ({selectedOtherAlbumCount} se moverán desde otro disco)
                </span>
              )}
            </span>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={selectedIds.length === 0 || isSubmitting}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer shadow-xs"
          >
            <Check className="w-3.5 h-3.5" />
            <span>
              {isSubmitting
                ? 'Agregando...'
                : selectedIds.length === 1
                  ? 'Añadir 1 canción'
                  : `Añadir ${selectedIds.length || ''} canciones`}
            </span>
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
};
