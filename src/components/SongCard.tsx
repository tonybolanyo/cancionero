import React, { useMemo } from 'react';
import {
  Play,
  FileText,
  Edit3,
  Download,
  History,
  FileCode,
  Trash2,
  Youtube,
  ExternalLink,
  Disc,
  Clock,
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

interface SongCardProps {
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

export const SongCard: React.FC<SongCardProps> = ({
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
  // Extract first 2-3 lines of lyrics for preview
  const lyricPreview = song.lyrics
    .split('\n')
    .filter(line => line.trim() && !line.startsWith('##') && !line.startsWith('#'))
    .slice(0, 2)
    .map(line => line.replace(/\[[^\]]+\]/g, '').trim())
    .filter(Boolean)
    .join(' / ');

  const hasSpotify = isSafeExternalUrl(song.spotifyUrl);
  const hasYoutube = isSafeExternalUrl(song.youtubeUrl);
  const hasAppleMusic = isSafeExternalUrl(song.appleMusicUrl);
  const hasSoundcloud = isSafeExternalUrl(song.soundcloudUrl);
  const hasDirectAudio = isValidPlayableAudioUrl(song.audioUrl) && !song.audioUrl?.startsWith('gdrive://');
  const hasAuthorDriveAudio = isAuthor && Boolean(song.driveFileId || song.audioUrl?.startsWith('gdrive://'));
  const hasAudio = hasSpotify || hasYoutube || hasAppleMusic || hasSoundcloud || hasDirectAudio || hasAuthorDriveAudio;

  const getStatusText = () => {
    switch (song.status) {
      case 'published':
        return 'Publicada';
      case 'draft':
        return 'Borrador en desarrollo';
      case 'private':
        return 'Inédita / Privada';
    }
  };

  return (
    <article
      className={`group relative flex flex-col justify-between p-6 rounded-2xl border shadow-[var(--shadow-card)] transition-all duration-300 ${
        selectionMode && isSelected
          ? 'bg-[var(--accent-subtle)]/35 border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40'
          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-elevated)]'
      }`}
    >
      <div>
        {/* Unboxed Header Metadata with typographic separators (NO PILLS) */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)] mb-3 font-medium">
          {selectionMode && onToggleSelect && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(song.id);
              }}
              aria-pressed={isSelected}
              aria-label={isSelected ? `Deseleccionar ${song.title}` : `Seleccionar ${song.title}`}
              className="inline-flex items-center justify-center text-[var(--accent-primary)] hover:opacity-80 cursor-pointer mr-0.5"
              title="Seleccionar canción para acción en lote"
            >
              {isSelected ? (
                <CheckSquare className="w-4 h-4" />
              ) : (
                <Square className="w-4 h-4 text-[var(--text-muted)]" />
              )}
            </button>
          )}
          <span className="text-[var(--accent-primary)] font-semibold">{getStatusText()}</span>
          <span aria-hidden="true">·</span>
          <span>{formatYearMonth(song.year, song.month, 'short')}</span>
          <span aria-hidden="true">·</span>
          <span>{song.genre}</span>
          {song.key && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[var(--text-secondary)]">Tono {song.key}</span>
            </>
          )}
          {song.tempo && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{song.tempo} BPM</span>
            </>
          )}
          {meta.duration && (
            <>
              <span aria-hidden="true">·</span>
              <span
                className="inline-flex items-center gap-1 font-mono tabular-nums text-[var(--text-secondary)]"
                title="Duración de la canción"
              >
                <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                <span>{meta.duration}</span>
              </span>
            </>
          )}
        </div>

        {/* Primary Song Title */}
        <h3 
          onClick={() => onSelect(song)}
          className={`font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors cursor-pointer text-balance ${
            meta.albumTitle ? 'mb-1.5' : 'mb-3'
          }`}
        >
          {song.title}
        </h3>

        {/* Album membership & track position */}
        {meta.albumTitle && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] mb-3 min-w-0">
            <Disc className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            {meta.album && onSelectAlbum ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAlbum(meta.album!);
                }}
                className="font-medium hover:text-[var(--accent-primary)] hover:underline transition-colors truncate cursor-pointer text-left"
                title={`Ver álbum ${meta.albumTitle}`}
              >
                {meta.albumTitle}
              </button>
            ) : (
              <span className="font-medium truncate">{meta.albumTitle}</span>
            )}
            {meta.trackNumber !== undefined && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] shrink-0">
                · Pista {meta.trackNumber}
              </span>
            )}
          </div>
        )}

        {/* Lyrics Preview Excerpt */}
        {lyricPreview && (
          <p className="text-sm font-serif italic text-[var(--text-secondary)] leading-relaxed mb-5 line-clamp-2 border-l border-[var(--accent-border)] pl-3">
            "{lyricPreview}"
          </p>
        )}

        {/* Available Streaming Platforms / Audio availability */}
        <div className="flex items-center gap-3 mb-4 text-xs text-[var(--text-muted)]">
          {hasAudio ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                Disponible en:
              </span>
              {hasSpotify && (
                <a
                  href={song.spotifyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-[#1DB954] hover:underline font-medium"
                  title="Escuchar en Spotify (abre pestaña nueva)"
                >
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
                  className="inline-flex items-center gap-1 text-[#e53e3e] hover:underline font-medium"
                  title="Ver en YouTube (abre pestaña nueva)"
                >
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
                  className="inline-flex items-center gap-1 text-[#FA243C] hover:underline font-medium"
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
                  className="inline-flex items-center gap-1 text-[#FF5500] hover:underline font-medium"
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
              Sin enlaces de audio externos · Letra y acordes disponibles
            </span>
          )}
        </div>

        {/* Thematic Tags (Clickable for quick catalog filtering) */}
        {song.tags && song.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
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
                  className={`text-[11px] font-mono px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]'
                  }`}
                  title={`${isSelected ? 'Quitar filtro' : 'Filtrar canciones por'} #${tag}`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Card Actions Footer */}
      <div className="flex items-center justify-between pt-4 border-t border-[var(--border-subtle)] mt-auto">
        <button
          onClick={() => onSelect(song)}
          className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] transition-colors cursor-pointer"
        >
          {hasAudio ? (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Escuchar y ver letra</span>
            </>
          ) : (
            <>
              <FileText className="w-3.5 h-3.5" />
              <span>Leer letra y acordes</span>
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
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                isFavorite
                  ? 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/15'
                  : 'hover:text-rose-500 hover:bg-[var(--bg-surface-subtle)]'
              }`}
              title={isFavorite ? 'Quitar de mis favoritas (guardado local)' : 'Añadir a mis favoritas (guardado local)'}
            >
              <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
          )}

          {isAuthor && onOpenVisualizer && (
            <button
              onClick={() => onOpenVisualizer(song)}
              className="p-1.5 hover:text-red-500 rounded-md hover:bg-red-500/10 transition-colors cursor-pointer"
              title="Generar vídeo para YouTube (1080p)"
            >
              <Youtube className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => onDownloadMd(song)}
            className="p-1.5 hover:text-[var(--text-primary)] rounded-md hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
            title="Descargar archivo Markdown individual (.md)"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          
          {/* Author exclusive actions: Album assignment, Version history and Edit */}
          {isAuthor && (
            <>
              {onAssignToAlbum && (
                <button
                  type="button"
                  onClick={() => onAssignToAlbum(song)}
                  className="p-1.5 hover:text-[var(--accent-primary)] rounded-md hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                  title={
                    meta.albumTitle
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
                  className="p-1.5 hover:text-[var(--accent-primary)] rounded-md hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                  title="Historial de versiones Git de este tema (Solo autor)"
                >
                  <History className="w-3.5 h-3.5" />
                </button>
              )}
              {onRenameFile && (
                <button
                  onClick={() => onRenameFile(song)}
                  className="p-1.5 hover:text-[var(--accent-primary)] rounded-md hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                  title="Renombrar archivo songs/[nombre].md (Solo autor)"
                >
                  <FileCode className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                onClick={() => onEdit(song)}
                className="p-1.5 hover:text-[var(--accent-primary)] rounded-md hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer"
                title="Editar canción / letra / enlaces (Solo autor)"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              {onDelete && (
                <button
                  onClick={() => onDelete(song)}
                  className="p-1.5 hover:text-red-500 rounded-md hover:bg-red-500/10 transition-colors cursor-pointer"
                  title="Eliminar canción del catálogo (Solo autor)"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
};
