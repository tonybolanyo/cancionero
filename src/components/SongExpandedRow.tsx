import React, { useMemo } from 'react';
import {
  Play,
  FileText,
  Edit3,
  Download,
  History,
  Music2,
  Clock,
  Disc,
  FileCode,
  Trash2,
  Youtube,
  ExternalLink,
  CheckSquare,
  Square,
  Heart
} from 'lucide-react';
import { Song } from '../types/song';
import { Album } from '../types/album';
import { isSafeExternalUrl } from '../utils/authConfig';
import { isValidPlayableAudioUrl } from '../utils/markdownParser';
import { resolveSongListMetadata } from '../utils/songListMetadata';
import { formatYearMonth } from '../utils/releaseDate';

interface SongExpandedRowProps {
  song: Song;
  albums?: Album[];
  onSelect: (song: Song) => void;
  onSelectAlbum?: (album: Album) => void;
  onEdit: (song: Song) => void;
  onDownloadMd: (song: Song) => void;
  isAuthor: boolean;
  onViewHistory?: (song: Song) => void;
  onSelectTag?: (tag: string) => void;
  selectedTags?: string[];
  onRenameFile?: (song: Song) => void;
  onDelete?: (song: Song) => void;
  onOpenVisualizer?: (song: Song) => void;
  onAssignToAlbum?: (song: Song) => void;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (songId: string) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (songId: string) => void;
}

export const SongExpandedRow: React.FC<SongExpandedRowProps> = ({
  song,
  albums = [],
  onSelect,
  onSelectAlbum,
  onEdit,
  onDownloadMd,
  isAuthor,
  onViewHistory,
  onSelectTag,
  selectedTags = [],
  onRenameFile,
  onDelete,
  onOpenVisualizer,
  onAssignToAlbum,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  isFavorite = false,
  onToggleFavorite
}) => {
  const meta = useMemo(() => resolveSongListMetadata(song, albums), [song, albums]);
  // Extract up to 3 lines of lyrics for expanded preview
  const lyricLines = song.lyrics
    .split('\n')
    .filter(line => line.trim() && !line.startsWith('##') && !line.startsWith('#'))
    .slice(0, 3)
    .map(line => line.replace(/\[[^\]]+\]/g, '').trim())
    .filter(Boolean);

  const hasSpotify = isSafeExternalUrl(song.spotifyUrl);
  const hasYoutube = isSafeExternalUrl(song.youtubeUrl);
  const hasAppleMusic = isSafeExternalUrl(song.appleMusicUrl);
  const hasSoundcloud = isSafeExternalUrl(song.soundcloudUrl);
  const hasDirectAudio = isValidPlayableAudioUrl(song.audioUrl) && !song.audioUrl?.startsWith('gdrive://');
  const hasAuthorDriveAudio = isAuthor && Boolean(song.driveFileId || song.audioUrl?.startsWith('gdrive://'));
  const hasAudio = hasSpotify || hasYoutube || hasAppleMusic || hasSoundcloud || hasDirectAudio || hasAuthorDriveAudio;

  const getStatusBadge = () => {
    switch (song.status) {
      case 'published':
        return {
          label: 'Publicada',
          className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
        };
      case 'draft':
        return {
          label: 'Borrador en desarrollo',
          className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
        };
      case 'private':
        return {
          label: 'Inédita',
          className: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20'
        };
    }
  };

  const statusBadge = getStatusBadge();

  return (
    <article
      className={`group p-5 sm:p-6 rounded-2xl border shadow-[var(--shadow-card)] transition-all duration-200 flex flex-col lg:flex-row lg:items-center justify-between gap-6 ${
        selectionMode && isSelected
          ? 'bg-[var(--accent-subtle)]/35 border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40'
          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-elevated)]'
      }`}
    >
      {/* Left/Middle Content block */}
      <div className="flex-1 min-w-0 space-y-3">
        {/* Metadatos superiores */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
          {selectionMode && onToggleSelect && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(song.id);
              }}
              aria-pressed={isSelected}
              aria-label={isSelected ? `Deseleccionar ${song.title}` : `Seleccionar ${song.title}`}
              className="inline-flex items-center justify-center text-[var(--accent-primary)] hover:opacity-80 cursor-pointer"
              title="Seleccionar canción para acción en lote"
            >
              {isSelected ? (
                <CheckSquare className="w-4 h-4" />
              ) : (
                <Square className="w-4 h-4 text-[var(--text-muted)]" />
              )}
            </button>
          )}
          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusBadge.className}`}>
            {statusBadge.label}
          </span>
          <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
          <span>{formatYearMonth(song.year, song.month, 'short')}</span>
          <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
          <span className="text-[var(--text-secondary)]">{song.genre}</span>

          {song.key && (
            <>
              <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
              <span className="font-mono text-xs px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--accent-primary)] font-semibold">
                Tono {song.key}
              </span>
            </>
          )}

          {song.tempo && (
            <>
              <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
              <span className="font-mono tabular-nums text-xs">
                {song.tempo} BPM
              </span>
            </>
          )}

          {song.timeSignature && (
            <span className="font-mono text-xs text-[var(--text-muted)]">
              ({song.timeSignature})
            </span>
          )}

          {meta.duration && (
            <>
              <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
              <span
                className="flex items-center gap-1 font-mono tabular-nums text-xs text-[var(--text-secondary)]"
                title="Duración de la canción"
              >
                <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                {meta.duration}
              </span>
            </>
          )}

          {song.tuning && song.tuning !== 'Standard EADGBE' && (
            <>
              <span aria-hidden="true" className="text-[var(--border-subtle)]">·</span>
              <span className="text-[11px] text-[var(--text-muted)] font-mono">
                Afinación: {song.tuning}
              </span>
            </>
          )}
        </div>

        {/* Título de la canción y álbum */}
        <div>
          <h3
            onClick={() => onSelect(song)}
            className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors cursor-pointer inline-block"
          >
            {song.title}
          </h3>
          {meta.albumTitle && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)] mt-1">
              <Disc className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <span className="text-[var(--text-muted)]">Álbum:</span>
              {meta.album && onSelectAlbum ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAlbum(meta.album!);
                  }}
                  className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)] hover:underline transition-colors cursor-pointer"
                  title={`Ver álbum ${meta.albumTitle}`}
                >
                  {meta.albumTitle}
                </button>
              ) : (
                <span className="font-medium text-[var(--text-primary)]">{meta.albumTitle}</span>
              )}
              {meta.trackNumber !== undefined && (
                <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  · Pista {meta.trackNumber}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Letra ampliada / Preview de estrofas */}
        {lyricLines.length > 0 && (
          <div className="border-l-2 border-[var(--accent-primary)]/40 pl-3.5 py-0.5 my-2">
            {lyricLines.map((line, idx) => (
              <p
                key={idx}
                className="text-sm font-serif italic text-[var(--text-secondary)] leading-relaxed"
              >
                "{line}"
              </p>
            ))}
          </div>
        )}

        {/* Notas del autor o contexto si existen */}
        {song.notes && (
          <p className="text-xs text-[var(--text-muted)] line-clamp-1 italic">
            <span className="font-semibold not-italic">Nota:</span> {song.notes}
          </p>
        )}

        {/* Plataformas de audio y etiquetas */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs">
          {/* Audio links */}
          <div className="flex items-center gap-2">
            <Music2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            {hasAudio ? (
              <div className="flex flex-wrap items-center gap-2.5">
                {hasSpotify && (
                  <a
                    href={song.spotifyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-[#1DB954] font-medium hover:underline flex items-center gap-1"
                    title="Escuchar en Spotify (abre pestaña nueva)"
                  >
                    <Disc className="w-3 h-3" />
                    <span>Spotify</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {hasYoutube && (
                  <a
                    href={song.youtubeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-[#e53e3e] font-medium hover:underline flex items-center gap-1"
                    title="Ver en YouTube (abre pestaña nueva)"
                  >
                    <Play className="w-3 h-3" />
                    <span>YouTube</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {hasAppleMusic && (
                  <a
                    href={song.appleMusicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-[#FA243C] font-medium hover:underline flex items-center gap-1"
                    title="Escuchar en Apple Music (abre pestaña nueva)"
                  >
                    <span>Apple Music</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {hasSoundcloud && (
                  <a
                    href={song.soundcloudUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="text-[#FF5500] font-medium hover:underline flex items-center gap-1"
                    title="Escuchar en SoundCloud (abre pestaña nueva)"
                  >
                    <span>SoundCloud</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {(hasDirectAudio || hasAuthorDriveAudio) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(song);
                    }}
                    className="text-[var(--accent-primary)] hover:underline cursor-pointer font-medium"
                    title="Abrir maqueta en el reproductor"
                  >
                    Maqueta
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)] italic">
                Letra con cifrado de acordes
              </span>
            )}
          </div>

          {/* Tags */}
          {song.tags && song.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {song.tags.map((tag) => {
                const isSelected = selectedTags.some(
                  t => t.trim().toLowerCase() === tag.trim().toLowerCase()
                );
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectTag?.(tag);
                    }}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]'
                    }`}
                    title={`${isSelected ? 'Quitar filtro' : 'Filtrar por'} #${tag}`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Actions Block */}
      <div className="flex lg:flex-col items-center lg:items-end justify-between lg:justify-center gap-3 pt-4 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] lg:pl-6 shrink-0">
        <button
          onClick={() => onSelect(song)}
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent-primary)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer shadow-sm"
        >
          {hasAudio ? (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Escuchar y ver letra</span>
            </>
          ) : (
            <>
              <FileText className="w-3.5 h-3.5" />
              <span>Ver acordes y letra</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(song.id);
              }}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? `Quitar ${song.title} de favoritas` : `Guardar ${song.title} en favoritas`}
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                isFavorite
                  ? 'text-rose-500 bg-rose-500/10 border-rose-500/30 hover:bg-rose-500/15'
                  : 'hover:text-rose-500 hover:bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)]'
              }`}
              title={isFavorite ? 'Quitar de mis favoritas (guardado local)' : 'Añadir a mis favoritas (guardado local)'}
            >
              <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
          )}

          {isAuthor && onOpenVisualizer && (
            <button
              onClick={() => onOpenVisualizer(song)}
              className="p-2 hover:text-red-500 rounded-lg hover:bg-red-500/10 border border-[var(--border-subtle)] hover:border-red-500/30 transition-colors cursor-pointer"
              title="Generar vídeo para YouTube (1080p / 720p / 360p)"
            >
              <Youtube className="w-4 h-4 text-red-500" />
            </button>
          )}

          <button
            onClick={() => onDownloadMd(song)}
            className="p-2 hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
            title="Descargar archivo Markdown (.md)"
          >
            <Download className="w-4 h-4" />
          </button>

          {isAuthor && (
            <>
              {onAssignToAlbum && (
                <button
                  type="button"
                  onClick={() => onAssignToAlbum(song)}
                  className="p-2 hover:text-[var(--accent-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
                  title={
                    meta.albumTitle
                      ? `Disco: ${meta.albumTitle} · Cambiar o ajustar pista`
                      : 'Agregar canción a un disco'
                  }
                >
                  <Disc className="w-4 h-4" />
                </button>
              )}
              {onViewHistory && (
                <button
                  onClick={() => onViewHistory(song)}
                  className="p-2 hover:text-[var(--accent-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
                  title="Historial de versiones Git"
                >
                  <History className="w-4 h-4" />
                </button>
              )}
              {onRenameFile && (
                <button
                  onClick={() => onRenameFile(song)}
                  className="p-2 hover:text-[var(--accent-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
                  title="Renombrar archivo songs/[nombre].md"
                >
                  <FileCode className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => onEdit(song)}
                className="p-2 hover:text-[var(--accent-primary)] rounded-lg hover:bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] transition-colors cursor-pointer"
                title="Editar canción (letra, acordes, audio y datos)"
              >
                <Edit3 className="w-4 h-4" />
              </button>
              {onDelete && (
                <button
                  onClick={() => onDelete(song)}
                  className="p-2 hover:text-red-500 rounded-lg hover:bg-red-500/10 border border-red-500/20 text-red-500 transition-colors cursor-pointer"
                  title="Eliminar canción del catálogo (Solo autor)"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
};
