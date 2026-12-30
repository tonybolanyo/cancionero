import React, { useState, useMemo } from 'react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import {
  Play,
  FileText,
  Edit3,
  Download,
  History,
  ArrowUpDown,
  Disc,
  Music,
  ArrowUp,
  ArrowDown,
  FileCode,
  Trash2,
  CheckSquare,
  Square,
  Heart
} from 'lucide-react';
import { isValidPlayableAudioUrl } from '../utils/markdownParser';
import { resolveSongListMetadata, ResolvedSongListMeta } from '../utils/songListMetadata';
import { compareYearMonth, formatYearMonth } from '../utils/releaseDate';

interface SongCompactViewProps {
  songs: Song[];
  albums?: Album[];
  onSelect: (song: Song) => void;
  onSelectAlbum?: (album: Album) => void;
  onEdit: (song: Song) => void;
  onDownloadMd: (song: Song) => void;
  isAuthor: boolean;
  onViewHistory?: (song: Song) => void;
  onRenameFile?: (song: Song) => void;
  onDelete?: (song: Song) => void;
  onAssignToAlbum?: (song: Song) => void;
  selectionMode?: boolean;
  selectedSongIds?: Set<string>;
  onToggleSelect?: (songId: string) => void;
  onToggleSelectAll?: () => void;
  isFavorite?: (songId: string) => boolean;
  onToggleFavorite?: (songId: string) => void;
}

type SortField = 'title' | 'album' | 'duration' | 'year' | 'key' | 'tempo' | 'genre' | 'status';
type SortDirection = 'asc' | 'desc';

export const SongCompactView: React.FC<SongCompactViewProps> = ({
  songs,
  albums = [],
  onSelect,
  onSelectAlbum,
  onEdit,
  onDownloadMd,
  isAuthor,
  onViewHistory,
  onRenameFile,
  onDelete,
  onAssignToAlbum,
  selectionMode = false,
  selectedSongIds,
  onToggleSelect,
  onToggleSelectAll,
  isFavorite,
  onToggleFavorite
}) => {
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const metaBySongId = useMemo(() => {
    const map = new Map<string, ResolvedSongListMeta>();
    for (const song of songs) {
      map.set(song.id, resolveSongListMetadata(song, albums));
    }
    return map;
  }, [songs, albums]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const sortedSongs = useMemo(() => {
    if (!sortField) return songs;
    return [...songs].sort((a, b) => {
      let comparison = 0;
      const metaA = metaBySongId.get(a.id);
      const metaB = metaBySongId.get(b.id);
      switch (sortField) {
        case 'title':
          comparison = a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
          break;
        case 'album': {
          const albA = metaA?.albumTitle || '';
          const albB = metaB?.albumTitle || '';
          if (!albA && !albB) {
            return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
          }
          if (!albA) return 1;
          if (!albB) return -1;
          const albCmp = albA.localeCompare(albB, 'es', { sensitivity: 'base' });
          if (albCmp !== 0) {
            comparison = albCmp;
          } else {
            const trackA = metaA?.trackNumber ?? Number.POSITIVE_INFINITY;
            const trackB = metaB?.trackNumber ?? Number.POSITIVE_INFINITY;
            if (trackA !== trackB) {
              return trackA - trackB;
            }
            comparison = a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
          }
          break;
        }
        case 'duration': {
          const durA = metaA?.durationSeconds;
          const durB = metaB?.durationSeconds;
          if (durA === undefined && durB === undefined) {
            return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
          }
          if (durA === undefined) return 1;
          if (durB === undefined) return -1;
          comparison = durA - durB;
          break;
        }
        case 'year':
          comparison = compareYearMonth(a, b);
          break;
        case 'key':
          comparison = (a.key || '').localeCompare(b.key || '');
          break;
        case 'tempo':
          comparison = (a.tempo || 0) - (b.tempo || 0);
          break;
        case 'genre':
          comparison = (a.genre || '').localeCompare(b.genre || '', 'es');
          break;
        case 'status':
          comparison = a.status.localeCompare(b.status);
          break;
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [songs, sortField, sortDirection, metaBySongId]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent-primary)]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent-primary)]" />
    );
  };

  const getStatusDot = (status: Song['status']) => {
    switch (status) {
      case 'published':
        return <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Publicada" />;
      case 'draft':
        return <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="Borrador" />;
      case 'private':
        return <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" title="Inédita" />;
    }
  };

  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden shadow-[var(--shadow-card)]">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] font-mono uppercase tracking-wider text-[11px]">
              {selectionMode && (
                <th className="py-3 pl-4 pr-1 w-9 text-center">
                  {onToggleSelectAll && (
                    <button
                      type="button"
                      onClick={onToggleSelectAll}
                      className="inline-flex items-center justify-center text-[var(--accent-primary)] hover:opacity-80 cursor-pointer"
                      title="Seleccionar o deseleccionar todas las canciones visibles"
                      aria-label="Seleccionar o deseleccionar todas las canciones visibles"
                    >
                      {songs.length > 0 && songs.every((s) => selectedSongIds?.has(s.id)) ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                    </button>
                  )}
                </th>
              )}
              <th
                onClick={() => handleSort('status')}
                className={`py-3 ${selectionMode ? 'pl-2' : 'pl-4'} pr-2 font-semibold cursor-pointer select-none group w-12 text-center`}
                title="Ordenar por estado"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>Est.</span>
                  {renderSortIcon('status')}
                </div>
              </th>

              <th
                onClick={() => handleSort('title')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group"
                title="Ordenar por título"
              >
                <div className="flex items-center gap-1.5">
                  <span>Canción</span>
                  {renderSortIcon('title')}
                </div>
              </th>

              <th
                onClick={() => handleSort('album')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group hidden md:table-cell"
                title="Ordenar por álbum y pista"
              >
                <div className="flex items-center gap-1.5">
                  <span>Álbum</span>
                  {renderSortIcon('album')}
                </div>
              </th>

              <th
                onClick={() => handleSort('duration')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group text-center w-24 hidden sm:table-cell"
                title="Ordenar por duración"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>Duración</span>
                  {renderSortIcon('duration')}
                </div>
              </th>

              <th
                onClick={() => handleSort('key')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group text-center w-24"
                title="Ordenar por tonalidad"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>Tono</span>
                  {renderSortIcon('key')}
                </div>
              </th>

              <th
                onClick={() => handleSort('tempo')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group text-center w-28 hidden sm:table-cell"
                title="Ordenar por tempo (BPM)"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>Tempo</span>
                  {renderSortIcon('tempo')}
                </div>
              </th>

              <th
                onClick={() => handleSort('genre')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group hidden lg:table-cell"
                title="Ordenar por género"
              >
                <div className="flex items-center gap-1.5">
                  <span>Género</span>
                  {renderSortIcon('genre')}
                </div>
              </th>

              <th
                onClick={() => handleSort('year')}
                className="py-3 px-3 font-semibold cursor-pointer select-none group text-center w-24 hidden lg:table-cell"
                title="Ordenar por fecha (año y mes)"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>Fecha</span>
                  {renderSortIcon('year')}
                </div>
              </th>

              <th className="py-3 px-3 font-semibold text-center w-24 hidden xl:table-cell">
                Audio
              </th>

              <th className="py-3 pr-4 pl-3 font-semibold text-right w-36">
                Acciones
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {sortedSongs.map((song) => {
              const hasAudio = !!(song.spotifyUrl || song.youtubeUrl || song.soundcloudUrl || isValidPlayableAudioUrl(song.audioUrl));
              const meta = metaBySongId.get(song.id);
              const isRowSelected = Boolean(selectionMode && selectedSongIds?.has(song.id));
              return (
                <tr
                  key={song.id}
                  className={`transition-colors group ${
                    isRowSelected
                      ? 'bg-[var(--accent-subtle)]/35 hover:bg-[var(--accent-subtle)]/55'
                      : 'hover:bg-[var(--bg-surface-elevated)]'
                  }`}
                >
                  {selectionMode && (
                    <td className="py-2.5 pl-4 pr-1 text-center align-middle">
                      {onToggleSelect && (
                        <button
                          type="button"
                          onClick={() => onToggleSelect(song.id)}
                          aria-pressed={isRowSelected}
                          aria-label={isRowSelected ? `Deseleccionar ${song.title}` : `Seleccionar ${song.title}`}
                          className="inline-flex items-center justify-center text-[var(--accent-primary)] hover:opacity-80 cursor-pointer"
                        >
                          {isRowSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-[var(--text-muted)]" />
                          )}
                        </button>
                      )}
                    </td>
                  )}
                  {/* Status Indicator */}
                  <td className={`py-2.5 ${selectionMode ? 'pl-2' : 'pl-4'} pr-2 text-center align-middle`}>
                    <div className="flex justify-center items-center">
                      {getStatusDot(song.status)}
                    </div>
                  </td>

                  {/* Title & Compact Responsive Subline */}
                  <td className="py-2.5 px-3 align-middle">
                    <div className="flex flex-col">
                      <button
                        onClick={() => onSelect(song)}
                        className="text-left font-serif font-bold text-sm sm:text-base text-[var(--text-primary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer truncate max-w-xs sm:max-w-sm md:max-w-md"
                        title={song.title}
                      >
                        {song.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)] md:hidden mt-0.5">
                        {meta?.albumTitle && (
                          <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] truncate max-w-[200px]">
                            <Disc className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                            <span className="truncate">{meta.albumTitle}</span>
                            {meta.trackNumber !== undefined && (
                              <span className="font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                                #{meta.trackNumber}
                              </span>
                            )}
                          </span>
                        )}
                        {meta?.duration && (
                          <span className="font-mono tabular-nums sm:hidden">
                            {meta.albumTitle ? '· ' : ''}{meta.duration}
                          </span>
                        )}
                        <span className="sm:hidden">
                          {(meta?.albumTitle || meta?.duration) ? '· ' : ''}{song.genre} · {formatYearMonth(song.year, song.month, 'short')}
                          {song.tempo ? ` · ${song.tempo} BPM` : ''}
                        </span>
                      </div>
                    </div>
                  </td>

                  {/* Album & Track Number */}
                  <td className="py-2.5 px-3 align-middle hidden md:table-cell">
                    {meta?.albumTitle ? (
                      <div className="flex items-center gap-1.5 min-w-0 max-w-[210px]">
                        {meta.album && onSelectAlbum ? (
                          <button
                            type="button"
                            onClick={() => onSelectAlbum(meta.album!)}
                            className="text-left font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:underline transition-colors truncate cursor-pointer"
                            title={`${meta.albumTitle}${meta.trackNumber !== undefined ? ` · Pista ${meta.trackNumber}` : ''}`}
                          >
                            {meta.albumTitle}
                          </button>
                        ) : (
                          <span
                            className="text-[var(--text-secondary)] truncate"
                            title={`${meta.albumTitle}${meta.trackNumber !== undefined ? ` · Pista ${meta.trackNumber}` : ''}`}
                          >
                            {meta.albumTitle}
                          </span>
                        )}
                        {meta.trackNumber !== undefined && (
                          <span
                            className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] shrink-0"
                            title={`Pista ${meta.trackNumber} del álbum`}
                          >
                            #{meta.trackNumber}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[var(--text-muted)] font-mono">—</span>
                    )}
                  </td>

                  {/* Duration */}
                  <td className="py-2.5 px-3 text-center align-middle hidden sm:table-cell font-mono tabular-nums text-[var(--text-secondary)]">
                    {meta?.duration ? (
                      meta.duration
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>

                  {/* Key */}
                  <td className="py-2.5 px-3 text-center align-middle">
                    {song.key ? (
                      <span className="inline-block px-2 py-0.5 rounded font-mono font-bold text-xs bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--accent-primary)]">
                        {song.key}
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)] font-mono">—</span>
                    )}
                  </td>

                  {/* Tempo / Meter */}
                  <td className="py-2.5 px-3 text-center align-middle hidden sm:table-cell">
                    {song.tempo ? (
                      <div className="font-mono tabular-nums text-xs font-medium text-[var(--text-secondary)]">
                        <span>{song.tempo} BPM</span>
                        {song.timeSignature && (
                          <span className="text-[10px] text-[var(--text-muted)] block">
                            {song.timeSignature}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[var(--text-muted)] font-mono">—</span>
                    )}
                  </td>

                  {/* Genre */}
                  <td className="py-2.5 px-3 align-middle hidden lg:table-cell text-[var(--text-secondary)]">
                    {song.genre}
                  </td>

                  {/* Year / Month */}
                  <td className="py-2.5 px-3 text-center align-middle hidden lg:table-cell font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                    {formatYearMonth(song.year, song.month, 'short')}
                  </td>

                  {/* Audio badges */}
                  <td className="py-2.5 px-3 text-center align-middle hidden xl:table-cell">
                    <div className="flex items-center justify-center gap-1.5 text-xs">
                      {song.spotifyUrl && (
                        <span className="text-[#1DB954]" title="Spotify disponible">
                          <Disc className="w-3.5 h-3.5" />
                        </span>
                      )}
                      {song.youtubeUrl && (
                        <span className="text-[#e53e3e]" title="YouTube disponible">
                          <Play className="w-3.5 h-3.5" />
                        </span>
                      )}
                      {isValidPlayableAudioUrl(song.audioUrl) && (
                        <span className="text-[var(--accent-primary)]" title="Maqueta de audio">
                          <Music className="w-3.5 h-3.5" />
                        </span>
                      )}
                      {!hasAudio && (
                        <span className="text-[var(--text-muted)] text-[10px] italic">
                          Acordes
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Quick Actions */}
                  <td className="py-2.5 pr-4 pl-3 text-right align-middle">
                    <div className="flex items-center justify-end gap-1 text-[var(--text-muted)]">
                      <button
                        onClick={() => onSelect(song)}
                        className="px-2 py-1 rounded text-xs font-semibold text-[var(--accent-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer flex items-center gap-1"
                        title="Ver letra y acordes"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Ver</span>
                      </button>

                      {onToggleFavorite && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(song.id);
                          }}
                          aria-pressed={Boolean(isFavorite?.(song.id))}
                          aria-label={isFavorite?.(song.id) ? `Quitar ${song.title} de favoritas` : `Guardar ${song.title} en favoritas`}
                          className={`p-1 rounded transition-colors cursor-pointer ${
                            isFavorite?.(song.id)
                              ? 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/15'
                              : 'hover:text-rose-500 hover:bg-[var(--bg-surface-subtle)]'
                          }`}
                          title={isFavorite?.(song.id) ? 'Quitar de mis favoritas' : 'Añadir a mis favoritas'}
                        >
                          <Heart className={`w-3.5 h-3.5 ${isFavorite?.(song.id) ? 'fill-current' : ''}`} />
                        </button>
                      )}

                      <button
                        onClick={() => onDownloadMd(song)}
                        className="p-1 hover:text-[var(--text-primary)] rounded hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                        title="Descargar archivo .md"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>

                      {isAuthor && (
                        <>
                          {onAssignToAlbum && (
                            <button
                              type="button"
                              onClick={() => onAssignToAlbum(song)}
                              className="p-1 hover:text-[var(--accent-primary)] rounded hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                              title={
                                meta?.albumTitle
                                  ? `Disco: ${meta.albumTitle} · Cambiar o ajustar pista`
                                  : 'Agregar canción a un disco'
                              }
                            >
                              <Disc className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onViewHistory && (
                            <button
                              onClick={() => onViewHistory(song)}
                              className="p-1 hover:text-[var(--accent-primary)] rounded hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                              title="Historial de versiones Git"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onRenameFile && (
                            <button
                              onClick={() => onRenameFile(song)}
                              className="p-1 hover:text-[var(--accent-primary)] rounded hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                              title="Renombrar archivo songs/[nombre].md"
                            >
                              <FileCode className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => onEdit(song)}
                            className="p-1 hover:text-[var(--accent-primary)] rounded hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                            title="Editar canción (letra, acordes, audio y datos)"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {onDelete && (
                            <button
                              onClick={() => onDelete(song)}
                              className="p-1 hover:text-red-500 rounded hover:bg-red-500/10 text-red-500 transition-colors cursor-pointer"
                              title="Eliminar canción del catálogo (Solo autor)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
