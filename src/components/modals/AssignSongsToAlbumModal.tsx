import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  Disc,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-react';
import { Song } from '../../types/song';
import { Album } from '../../types/album';
import { AccessibleModal } from './AccessibleModal';
import { resolveSongListMetadata } from '../../utils/songListMetadata';
import { formatYearMonth } from '../../utils/releaseDate';
import { sortAlbumsByPublishedDesc } from '../../utils/catalogSorting';

export type AssignAlbumTarget =
  | { kind: 'existing'; albumId: string }
  | { kind: 'new'; title: string; year?: number };

export interface AssignSongsToAlbumModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetSongs: Song[];
  albums: Album[];
  onAssign: (
    target: AssignAlbumTarget,
    options?: { trackNumber?: number }
  ) => Promise<void> | void;
  onUnlinkSong?: (song: Song, albumId?: string) => Promise<void> | void;
}

export const AssignSongsToAlbumModal: React.FC<AssignSongsToAlbumModalProps> = ({
  isOpen,
  onClose,
  targetSongs,
  albums,
  onAssign,
  onUnlinkSong
}) => {
  const titleId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isSingleSong = targetSongs.length === 1;
  const singleSong = isSingleSong ? targetSongs[0] : null;

  const singleSongMeta = useMemo(() => {
    if (!singleSong) return null;
    return resolveSongListMetadata(singleSong, albums);
  }, [singleSong, albums]);

  const sortedAlbums = useMemo(() => sortAlbumsByPublishedDesc(albums), [albums]);

  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [albumQuery, setAlbumQuery] = useState('');
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>('');
  const [trackPositionMode, setTrackPositionMode] = useState<'end' | 'custom'>('end');
  const [customTrackNumber, setCustomTrackNumber] = useState<string>('');
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [newAlbumYear, setNewAlbumYear] = useState<string>(String(new Date().getFullYear()));
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setAlbumQuery('');
    setNewAlbumTitle('');
    setNewAlbumYear(String(new Date().getFullYear()));
    setIsSubmitting(false);

    if (sortedAlbums.length === 0) {
      setMode('new');
      setSelectedAlbumId('');
    } else {
      setMode('existing');
      setSelectedAlbumId(singleSongMeta?.albumId || sortedAlbums[0]?.id || '');
    }

    if (singleSongMeta?.trackNumber) {
      setTrackPositionMode('custom');
      setCustomTrackNumber(String(singleSongMeta.trackNumber));
    } else {
      setTrackPositionMode('end');
      setCustomTrackNumber('');
    }
  }, [isOpen, sortedAlbums, singleSongMeta?.albumId, singleSongMeta?.trackNumber]);

  const filteredAlbums = useMemo(() => {
    const q = albumQuery
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!q) return sortedAlbums;
    return sortedAlbums.filter((alb) => {
      const hay = [alb.title, alb.artist || '', String(alb.year || '')]
        .join(' ')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return hay.includes(q);
    });
  }, [sortedAlbums, albumQuery]);

  const selectedAlbum = useMemo(
    () => sortedAlbums.find((a) => a.id === selectedAlbumId),
    [sortedAlbums, selectedAlbumId]
  );

  const canSubmit =
    !isSubmitting &&
    targetSongs.length > 0 &&
    (mode === 'existing' ? Boolean(selectedAlbumId) : Boolean(newAlbumTitle.trim()));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setIsSubmitting(true);
    try {
      const parsedTrack =
        isSingleSong && trackPositionMode === 'custom'
          ? parseInt(customTrackNumber, 10)
          : undefined;
      const validTrackNumber =
        typeof parsedTrack === 'number' && Number.isFinite(parsedTrack) && parsedTrack >= 1
          ? parsedTrack
          : undefined;

      if (mode === 'new') {
        const parsedYear = parseInt(newAlbumYear, 10);
        await onAssign(
          {
            kind: 'new',
            title: newAlbumTitle.trim(),
            year: Number.isFinite(parsedYear) && parsedYear >= 1900 ? parsedYear : undefined
          },
          { trackNumber: validTrackNumber }
        );
      } else {
        await onAssign(
          { kind: 'existing', albumId: selectedAlbumId },
          { trackNumber: validTrackNumber }
        );
      }
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnlink = async () => {
    if (!singleSong || !onUnlinkSong || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onUnlinkSong(singleSong, singleSongMeta?.albumId);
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
      initialFocusRef={mode === 'existing' ? searchInputRef : undefined}
      panelClassName="relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-[var(--bg-modal)] border border-[var(--border-subtle)] shadow-[var(--modal-shadow)] text-[var(--text-primary)] overflow-hidden"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3 bg-[var(--bg-surface)]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] flex items-center justify-center shrink-0 mt-0.5">
              <Disc className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                {isSingleSong ? 'Agregar canción a un disco' : `Agregar ${targetSongs.length} canciones a un disco`}
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                {isSingleSong && singleSong
                  ? singleSong.title
                  : targetSongs
                      .slice(0, 3)
                      .map((s) => s.title)
                      .join(', ') + (targetSongs.length > 3 ? ` y ${targetSongs.length - 3} más` : '')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer shrink-0"
            aria-label="Cerrar selector de disco"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="px-5 pt-3.5 pb-2 bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)]">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('existing')}
              disabled={sortedAlbums.length === 0}
              className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-45 ${
                mode === 'existing'
                  ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'bg-transparent border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Disco existente ({sortedAlbums.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                mode === 'new'
                  ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold shadow-xs'
                  : 'bg-transparent border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Crear disco nuevo</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {mode === 'existing' ? (
            <>
              {sortedAlbums.length > 4 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={albumQuery}
                    onChange={(e) => setAlbumQuery(e.target.value)}
                    placeholder="Filtrar discos por título o año..."
                    className="w-full pl-8 pr-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
                  />
                </div>
              )}

              <div className="border border-[var(--border-subtle)] rounded-xl divide-y divide-[var(--border-subtle)] max-h-60 overflow-y-auto">
                {filteredAlbums.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    No se encontraron discos con ese criterio.
                  </div>
                ) : (
                  filteredAlbums.map((alb) => {
                    const isChosen = selectedAlbumId === alb.id;
                    const isCurrentOfSingle = singleSongMeta?.albumId === alb.id;
                    const trackCount = alb.tracks?.length || 0;
                    const dateText = formatYearMonth(alb.year, alb.month, 'short');

                    return (
                      <button
                        key={alb.id}
                        type="button"
                        onClick={() => setSelectedAlbumId(alb.id)}
                        className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          isChosen
                            ? 'bg-[var(--accent-subtle)]/70'
                            : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-elevated)]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                              isChosen
                                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-text)]'
                                : 'border-[var(--border-medium)]'
                            }`}
                          >
                            {isChosen && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate">
                                {alb.title}
                              </span>
                              {isCurrentOfSingle && (
                                <span className="text-[10px] font-mono text-[var(--accent-primary)] font-semibold shrink-0">
                                  (Actual)
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                              {dateText && <span>{dateText}</span>}
                              {dateText && <span aria-hidden="true">·</span>}
                              <span className="font-mono tabular-nums">
                                {trackCount} {trackCount === 1 ? 'pista' : 'pistas'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                  Título del nuevo álbum <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newAlbumTitle}
                  onChange={(e) => setNewAlbumTitle(e.target.value)}
                  placeholder="ej. Canciones de madrugada"
                  required
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Año de publicación (opcional)
                </label>
                <input
                  type="number"
                  value={newAlbumYear}
                  onChange={(e) => setNewAlbumYear(e.target.value)}
                  min="1900"
                  max="2100"
                  className="w-32 px-3 py-2 text-xs font-mono rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
                />
              </div>
            </div>
          )}

          {/* Single-song track position option */}
          {isSingleSong && (mode === 'existing' ? Boolean(selectedAlbum) : true) && (
            <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2.5">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Orden de pista en el disco
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="radio"
                    name="track-pos-mode"
                    checked={trackPositionMode === 'end'}
                    onChange={() => setTrackPositionMode('end')}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>
                    {mode === 'existing' && selectedAlbum
                      ? `Al final (Pista #${(selectedAlbum.tracks?.length || 0) + (singleSongMeta?.albumId === selectedAlbum.id ? 0 : 1)})`
                      : 'Pista #1'}
                  </span>
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="radio"
                    name="track-pos-mode"
                    checked={trackPositionMode === 'custom'}
                    onChange={() => setTrackPositionMode('custom')}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>Pista N°:</span>
                </label>

                {trackPositionMode === 'custom' && (
                  <input
                    type="number"
                    min="1"
                    value={customTrackNumber}
                    onChange={(e) => setCustomTrackNumber(e.target.value)}
                    placeholder="1"
                    className="w-16 px-2 py-1 text-xs font-mono text-center rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)]"
                  />
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2.5">
          <div>
            {isSingleSong && singleSongMeta?.albumId && onUnlinkSong && (
              <button
                type="button"
                onClick={() => void handleUnlink()}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer disabled:opacity-45"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Quitar del disco actual</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer shadow-xs"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {isSubmitting
                  ? 'Guardando...'
                  : mode === 'new'
                    ? 'Crear y guardar'
                    : isSingleSong
                      ? 'Guardar en disco'
                      : `Agregar ${targetSongs.length} al disco`}
              </span>
            </button>
          </div>
        </div>
      </form>
    </AccessibleModal>
  );
};
