import React, { useState } from 'react';
import { X, Music, Download, AlertCircle, Check, Loader, Disc3 } from 'lucide-react';
import { Song, SongStatus } from '../types/song';
import { Album, AlbumTrack } from '../types/album';
import { StorageService } from '../services/storageService';
import { GitHubSyncService } from '../services/githubSyncService';
import { useAuth } from '../context/AuthContext';
import { isRuntimeAuthorVerified, isServerCookieAuthActive } from '../utils/authConfig';
import { resolveAppUrl } from '../utils/appUrl';
import { AccessibleModal } from './modals/AccessibleModal';
import { buildUniqueSlugForSong, slugifySongTitle } from '../utils/songSlug';
import { MONTH_OPTIONS, formatYearMonth, normalizeMonth } from '../utils/releaseDate';

export interface SpotifyAlbumImportWorkspaceProps {
  onImport: (songs: Song[], album?: Album) => void;
  existingSongs: Song[];
  onClose?: () => void;
  onComplete?: () => void;
  mode?: 'modal' | 'page';
}

interface SpotifyAlbumImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (songs: Song[], album?: Album) => void;
  existingSongs: Song[];
}

interface AlbumData {
  id: string;
  title: string;
  artist: string;
  year: number;
  month?: number;
  coverImage?: string;
  spotifyUrl: string;
  songs: AlbumSong[];
}

interface AlbumSong {
  title: string;
  artist?: string;
  duration?: string;
  spotifyTrackUrl?: string;
}

const slugify = (text: string): string => slugifySongTitle(text);

export const SpotifyAlbumImportWorkspace: React.FC<SpotifyAlbumImportWorkspaceProps> = ({
  onImport,
  existingSongs,
  onClose,
  onComplete,
  mode = 'page'
}) => {
  const { token, authorToken, user, isAuthenticated, isAuthor } = useAuth();
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [albumTitle, setAlbumTitle] = useState('');
  const [artistName, setArtistName] = useState('');
  const [albumYear, setAlbumYear] = useState(new Date().getFullYear());
  const [albumMonth, setAlbumMonth] = useState<number | ''>('');
  const [coverImage, setCoverImage] = useState('');
  const [songsList, setSongsList] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [selectedSongs, setSelectedSongs] = useState<Set<string>>(new Set());
  const [albumData, setAlbumData] = useState<AlbumData | null>(null);
  const [importStatus, setImportStatus] = useState<'idle' | 'processing' | 'done'>('idle');

  const existingById = new Map<string, Song>(existingSongs.map(s => [s.id, s]));
  const existingBySlug = new Map<string, Song>(existingSongs.map(s => [slugify(s.title), s]));

  const findExistingSong = (title: string): Song | undefined => {
    const slug = slugify(title);
    return existingById.get(slug) || existingBySlug.get(slug);
  };

  const applyExtractedAlbum = (
    albumId: string,
    payload: {
      title: string;
      artist: string;
      year: number;
      month?: number;
      coverImage?: string;
      spotifyUrl: string;
      tracks: AlbumSong[];
    },
    warning?: string
  ) => {
    const safeMonth = normalizeMonth(payload.month);
    setAlbumTitle(payload.title || '');
    setArtistName(payload.artist || '');
    setAlbumYear(payload.year || new Date().getFullYear());
    setAlbumMonth(safeMonth ?? '');
    setCoverImage(payload.coverImage || '');
    if (payload.spotifyUrl) {
      setSpotifyUrl(payload.spotifyUrl);
    }

    if (payload.tracks.length > 0) {
      setSongsList(payload.tracks.map(t => t.title).join('\n'));
      const resolvedAlbum: AlbumData = {
        id: slugify(payload.title) || `album-${albumId.toLowerCase()}`,
        title: payload.title,
        artist: payload.artist || 'Tony',
        year: payload.year || new Date().getFullYear(),
        month: safeMonth,
        coverImage: payload.coverImage,
        spotifyUrl: payload.spotifyUrl || spotifyUrl,
        songs: payload.tracks
      };
      setAlbumData(resolvedAlbum);
      const initialSelected = new Set<string>();
      payload.tracks.forEach((track, idx) => {
        if (!findExistingSong(track.title)) {
          initialSelected.add(idx.toString());
        }
      });
      setSelectedSongs(initialSelected);
      setInfoNotice(
        warning ||
          `Metadatos cargados desde Spotify (${payload.tracks.length} pistas detectadas). Revisa las canciones y confirma la importación.`
      );
    } else {
      setManualMode(true);
      setInfoNotice(
        warning ||
          'Se obtuvieron datos parciales de Spotify. Completa la lista de canciones manualmente.'
      );
    }
  };

  const handleExtractSpotifyData = async () => {
    setError(null);
    setInfoNotice(null);
    setIsLoading(true);

    try {
      const urlMatch =
        spotifyUrl.match(/album\/([a-zA-Z0-9]{10,40})/) ||
        spotifyUrl.match(/spotify:album:([a-zA-Z0-9]{10,40})/);
      if (!urlMatch) {
        throw new Error('URL de Spotify inválida. Por favor, usa un enlace de disco válido.');
      }

      const albumId = urlMatch[1];

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Requested-With': 'cancionero-client'
      };
      if (authorToken) {
        headers.Authorization = `Bearer ${authorToken}`;
      }

      const response = await fetch(
        resolveAppUrl(`api/spotify/album/${encodeURIComponent(albumId)}`),
        {
          method: 'GET',
          credentials: 'include',
          headers,
          cache: 'no-cache'
        }
      );

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await response.json();
        if (response.ok && data?.success && data?.album) {
          applyExtractedAlbum(
            albumId,
            {
              title: data.album.title || '',
              artist: data.album.artist || '',
              year: Number(data.album.year) || new Date().getFullYear(),
              month: normalizeMonth(data.album.month),
              coverImage: data.album.coverImage || undefined,
              spotifyUrl: data.album.spotifyUrl || spotifyUrl,
              tracks: Array.isArray(data.album.tracks) ? data.album.tracks : []
            },
            data.warning
          );
          return;
        }
      }

      // Fallback for static deployments without Express API: try Spotify public oEmbed directly
      try {
        const oembedRes = await fetch(
          `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/album/${albumId}`)}`
        );
        if (oembedRes.ok) {
          const oembedData = await oembedRes.json();
          if (oembedData?.title) {
            applyExtractedAlbum(
              albumId,
              {
                title: String(oembedData.title),
                artist: String(oembedData.author_name || ''),
                year: new Date().getFullYear(),
                coverImage: oembedData.thumbnail_url || undefined,
                spotifyUrl: `https://open.spotify.com/album/${albumId}`,
                tracks: []
              },
              'Se cargaron título y portada desde Spotify oEmbed. Añade la lista de canciones manualmente.'
            );
            return;
          }
        }
      } catch {
        // ignore oEmbed fallback error
      }

      setManualMode(true);
      setError('No se pudo consultar automáticamente Spotify. Completa los detalles del disco manualmente.');
    } catch (err) {
      setManualMode(true);
      setError(err instanceof Error ? err.message : 'Error al procesar la URL de Spotify');
    } finally {
      setIsLoading(false);
    }
  };

  const handleParseSongs = () => {
    setError(null);
    setInfoNotice(null);
    const lines = songsList
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0);

    if (lines.length === 0) {
      setError('Por favor, ingresa al menos una canción.');
      return;
    }

    const songs: AlbumSong[] = lines.map(title => ({
      title,
      artist: artistName || undefined
    }));

    const newAlbum: AlbumData = {
      id: slugify(albumTitle) || `album-${Date.now()}`,
      title: albumTitle.trim(),
      artist: artistName.trim(),
      year: albumYear,
      month: normalizeMonth(albumMonth),
      coverImage: coverImage.trim() || undefined,
      spotifyUrl: spotifyUrl.trim(),
      songs
    };

    setAlbumData(newAlbum);
    const initialSelected = new Set<string>();
    songs.forEach((song, i) => {
      if (!findExistingSong(song.title)) {
        initialSelected.add(i.toString());
      }
    });
    setSelectedSongs(initialSelected);
  };

  const handleToggleSong = (index: string) => {
    const newSelected = new Set(selectedSongs);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedSongs(newSelected);
  };

  const handleImportSongs = async () => {
    if (!albumData) return;

    setImportStatus('processing');
    setError(null);

    try {
      const now = new Date().toISOString();
      const existingAlbums = StorageService.getAlbums();
      const albumSlug = slugify(albumData.title) || albumData.id || `album-${Date.now()}`;
      const existingAlbum = existingAlbums.find(
        a =>
          a.id === albumSlug ||
          a.id === albumData.id ||
          (albumData.spotifyUrl && a.spotifyUrl === albumData.spotifyUrl)
      );
      const targetAlbumId = existingAlbum?.id || albumSlug;

      const songsToUpsert: Song[] = [];
      const seenSongIds = new Set<string>();
      const albumTracks: AlbumTrack[] = [];

      albumData.songs.forEach((albumSong, idx) => {
        const songSlug = buildUniqueSlugForSong(
          albumSong.title,
          [...existingSongs, ...songsToUpsert],
          undefined,
          `track-${idx + 1}`
        );
        const existingSong = findExistingSong(albumSong.title);
        const isSelected = selectedSongs.has(idx.toString());

        const resolvedSpotifyDuration = !manualMode ? albumSong.duration : undefined;

        if (existingSong) {
          const resolvedMonth =
            normalizeMonth(existingSong.month) ??
            (existingSong.year === albumData.year ? normalizeMonth(albumData.month) : undefined);
          const linkedSong: Song = {
            ...existingSong,
            ...(resolvedMonth !== undefined ? { month: resolvedMonth } : {}),
            albumId: targetAlbumId,
            albumTitle: albumData.title,
            trackNumber: idx + 1,
            duration: existingSong.duration || albumSong.duration,
            spotifyDuration: existingSong.spotifyDuration || resolvedSpotifyDuration,
            coverImage: existingSong.coverImage || albumData.coverImage,
            spotifyUrl: existingSong.spotifyUrl || albumSong.spotifyTrackUrl || albumData.spotifyUrl || undefined,
            updatedAt: now
          };

          if (!seenSongIds.has(linkedSong.id)) {
            seenSongIds.add(linkedSong.id);
            songsToUpsert.push(linkedSong);
          }

          albumTracks.push({
            id: `track-${targetAlbumId}-${idx + 1}`,
            songId: linkedSong.id,
            title: linkedSong.title,
            order: idx + 1,
            duration: linkedSong.duration || resolvedSpotifyDuration,
            spotifyDuration: linkedSong.spotifyDuration || resolvedSpotifyDuration
          });
          return;
        }

        if (!isSelected) {
          albumTracks.push({
            id: `track-${targetAlbumId}-${idx + 1}`,
            title: albumSong.title,
            order: idx + 1,
            duration: albumSong.duration,
            spotifyDuration: resolvedSpotifyDuration
          });
          return;
        }

        const newSong: Song = {
          id: songSlug,
          title: albumSong.title,
          status: 'draft' as SongStatus,
          year: albumData.year,
          ...(albumData.month !== undefined ? { month: albumData.month } : {}),
          genre: 'Canción de Autor',
          key: '',
          duration: albumSong.duration,
          spotifyDuration: resolvedSpotifyDuration,
          albumId: targetAlbumId,
          albumTitle: albumData.title,
          trackNumber: idx + 1,
          coverImage: albumData.coverImage || undefined,
          lyrics: `## Estrofa 1\n\n## Estribillo\n`,
          spotifyUrl: albumSong.spotifyTrackUrl || albumData.spotifyUrl || undefined,
          notes: `Del disco '${albumData.title}'${albumData.artist ? ` de ${albumData.artist}` : ''}`,
          tags: [albumSlug, 'acústico'].filter(Boolean),
          createdAt: now,
          updatedAt: now
        };

        if (!seenSongIds.has(newSong.id)) {
          seenSongIds.add(newSong.id);
          songsToUpsert.push(newSong);
        }

        albumTracks.push({
          id: `track-${targetAlbumId}-${idx + 1}`,
          songId: newSong.id,
          title: newSong.title,
          order: idx + 1,
          duration: newSong.duration,
          spotifyDuration: resolvedSpotifyDuration
        });
      });

      if (songsToUpsert.length === 0 && albumTracks.length === 0) {
        setError('No hay canciones válidas para importar o vincular al álbum.');
        setImportStatus('idle');
        return;
      }

      // Persist all new/linked songs locally
      for (const song of songsToUpsert) {
        StorageService.upsertSong(song);
      }

      const resolvedAlbumMonth = normalizeMonth(albumData.month) ?? normalizeMonth(existingAlbum?.month);
      // Create or update Album record linked to those song IDs
      const albumRecord: Album = {
        id: targetAlbumId,
        title: albumData.title,
        artist: albumData.artist || existingAlbum?.artist,
        year: albumData.year,
        ...(resolvedAlbumMonth !== undefined ? { month: resolvedAlbumMonth } : {}),
        notes:
          existingAlbum?.notes ||
          (albumData.artist ? `Álbum de ${albumData.artist}` : `Álbum "${albumData.title}"`),
        coverImage: albumData.coverImage || existingAlbum?.coverImage,
        spotifyUrl: albumData.spotifyUrl || existingAlbum?.spotifyUrl,
        tracks: albumTracks,
        createdAt: existingAlbum?.createdAt || now,
        updatedAt: now
      };

      const updatedAlbums = StorageService.upsertAlbum(albumRecord);
      const updatedSongsCatalog = StorageService.getSongs();

      // Execute ONE atomic commit (songs/*.md + catalog.json + albums.json + setlists.json)
      if ((isAuthenticated || token || (isServerCookieAuthActive() && isRuntimeAuthorVerified())) && isAuthor) {
        try {
          await GitHubSyncService.pushFullCatalog(
            updatedSongsCatalog,
            `feat(spotify): importar álbum "${albumData.title}" (${songsToUpsert.length} temas vinculados)`,
            token,
            GitHubSyncService.getRemoteConfig(user?.login),
            {
              albums: updatedAlbums,
              changedFiles: songsToUpsert.map(s => `songs/${s.id}.md`)
            }
          );
        } catch (gitErr) {
          console.warn('Could not push to GitHub:', gitErr);
        }
      }

      setImportStatus('done');
      onImport(songsToUpsert, albumRecord);

      // Reset form after successful import
      setTimeout(() => {
        setSpotifyUrl('');
        setManualMode(false);
        setAlbumTitle('');
        setArtistName('');
        setAlbumMonth('');
        setCoverImage('');
        setSongsList('');
        setAlbumData(null);
        setSelectedSongs(new Set());
        setInfoNotice(null);
        setImportStatus('idle');
        (onComplete ?? onClose)?.();
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al importar las canciones');
      setImportStatus('idle');
    }
  };

  const isModal = mode === 'modal';

  return (
    <div
      className={
        isModal
          ? 'bg-[var(--bg-modal)] border border-[var(--border-subtle)] rounded-2xl shadow-[var(--modal-shadow)] w-full max-w-2xl overflow-hidden text-[var(--text-primary)]'
          : 'w-full max-w-3xl mx-auto rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm overflow-hidden text-[var(--text-primary)]'
      }
    >
      {/* Header */}
      <div
        className={`flex items-center justify-between p-6 border-b border-[var(--border-subtle)] ${
          isModal ? 'bg-[var(--bg-modal)]' : 'bg-[var(--bg-surface-subtle)]/60'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent-subtle)] border border-[var(--accent-border)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
            <Music size={18} />
          </div>
          {isModal ? (
            <h2 id="spotify-import-modal-title" className="font-serif text-xl font-bold text-[var(--text-primary)]">
              Importar Disco de Spotify
            </h2>
          ) : (
            <h1 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
              Importar Disco de Spotify
            </h1>
          )}
        </div>
        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] rounded-lg transition cursor-pointer"
            aria-label="Cerrar"
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* Content */}
      <div className={isModal ? 'p-6 max-h-[70vh] overflow-y-auto bg-[var(--bg-surface)]' : 'p-6'}>
        {error && (
          <div className="mb-4 p-4 bg-[var(--state-error-bg)] border border-[var(--state-error-border)] text-[var(--state-error-text)] rounded-xl">
            <div className="flex items-start gap-3">
              <AlertCircle className="shrink-0 mt-0.5" size={20} />
              <p className="text-sm">{error}</p>
            </div>
          </div>
        )}

        {infoNotice && !error && (
          <div className="mb-4 p-4 bg-[var(--state-info-bg)] border border-[var(--state-info-border)] text-[var(--state-info-text)] rounded-xl">
            <div className="flex items-start gap-3">
              <Disc3 className="shrink-0 mt-0.5" size={20} />
              <p className="text-sm">{infoNotice}</p>
            </div>
          </div>
        )}

        {importStatus === 'done' && (
          <div className="mb-4 p-4 bg-[var(--state-success-bg)] border border-[var(--state-success-border)] text-[var(--state-success-text)] rounded-xl">
            <div className="flex items-start gap-3">
              <Check className="shrink-0 mt-0.5" size={20} />
              <p className="text-sm font-medium">
                ¡Álbum y canciones importados y vinculados exitosamente!
              </p>
            </div>
          </div>
        )}

        {!albumData ? (
          <>
            {/* Spotify URL Input */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                URL de Spotify del Disco
              </label>
              <input
                type="url"
                value={spotifyUrl}
                onChange={(e) => {
                  setSpotifyUrl(e.target.value);
                  if (manualMode) setManualMode(false);
                }}
                placeholder="https://open.spotify.com/album/..."
                className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none focus:border-[var(--input-border-focus)]"
                disabled={isLoading}
              />
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Pega el enlace del álbum de Spotify para cargar título, portada, fecha y tracklist automáticamente.
              </p>
            </div>

            {spotifyUrl && !manualMode && (
              <button
                type="button"
                onClick={handleExtractSpotifyData}
                disabled={isLoading}
                className="w-full mb-6 px-4 py-2.5 bg-[var(--button-primary-bg)] hover:bg-[var(--button-primary-hover-bg)] disabled:bg-[var(--button-primary-disabled-bg)] disabled:text-[var(--button-primary-disabled-text)] text-[var(--button-primary-text)] font-semibold rounded-lg transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader size={18} className="animate-spin" />
                    Cargando datos de Spotify...
                  </>
                ) : (
                  <>
                    <Download size={18} />
                    Cargar Datos desde Spotify
                  </>
                )}
              </button>
            )}

            {/* Manual Entry */}
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                  Nombre del Disco
                </label>
                <input
                  type="text"
                  value={albumTitle}
                  onChange={(e) => setAlbumTitle(e.target.value)}
                  placeholder="ej: Cartas sin sello"
                  className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none focus:border-[var(--input-border-focus)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                    Artista
                  </label>
                  <input
                    type="text"
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder="ej: Tony Bolaño"
                    className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none focus:border-[var(--input-border-focus)]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                    Año
                  </label>
                  <input
                    type="number"
                    value={albumYear}
                    onChange={(e) => setAlbumYear(parseInt(e.target.value, 10) || new Date().getFullYear())}
                    className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] font-mono focus:outline-none focus:border-[var(--input-border-focus)]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                    Mes (opcional)
                  </label>
                  <select
                    value={albumMonth}
                    onChange={(e) => setAlbumMonth(e.target.value ? parseInt(e.target.value, 10) : '')}
                    className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] focus:outline-none focus:border-[var(--input-border-focus)] cursor-pointer"
                  >
                    <option value="">Sin especificar</option>
                    {MONTH_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                  URL de Portada (opcional)
                </label>
                <input
                  type="url"
                  value={coverImage}
                  onChange={(e) => setCoverImage(e.target.value)}
                  placeholder="https://i.scdn.co/image/..."
                  className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none focus:border-[var(--input-border-focus)]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-[var(--text-secondary)] mb-2">
                  Canciones (una por línea)
                </label>
                <textarea
                  value={songsList}
                  onChange={(e) => setSongsList(e.target.value)}
                  placeholder="Me quedo&#10;Cinco años y un faro&#10;Boleros y verdades&#10;..."
                  className="w-full px-4 py-2 border border-[var(--input-border)] rounded-lg bg-[var(--input-bg)] text-[var(--input-text)] placeholder:text-[var(--input-placeholder)] focus:outline-none focus:border-[var(--input-border-focus)] font-mono text-sm"
                  rows={8}
                />
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Puedes pegar la lista de Spotify o escribir los nombres manualmente
                </p>
              </div>

              <button
                type="button"
                onClick={handleParseSongs}
                disabled={!albumTitle || !artistName || !songsList}
                className="w-full px-4 py-2.5 bg-[var(--button-primary-bg)] hover:bg-[var(--button-primary-hover-bg)] disabled:bg-[var(--button-primary-disabled-bg)] disabled:text-[var(--button-primary-disabled-text)] text-[var(--button-primary-text)] font-semibold rounded-lg transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                <Music size={18} />
                Revisar Canciones
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Album Info */}
            <div className="mb-6 p-4 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-xl flex items-center gap-4">
              {albumData.coverImage && (
                <img
                  src={albumData.coverImage}
                  alt={albumData.title}
                  className="w-16 h-16 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0"
                />
              )}
              <div className="min-w-0">
                <h3 className="font-serif font-semibold text-[var(--text-primary)] mb-1 truncate">
                  {albumData.title}
                </h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  {albumData.artist} ({formatYearMonth(albumData.year, albumData.month, 'short')})
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-1 font-mono">
                  {albumData.songs.length} pistas · se creará/actualizará el registro del álbum
                </p>
              </div>
            </div>

            {/* Songs List */}
            <div className="space-y-2">
              <h4 className="text-sm font-medium text-[var(--text-secondary)] mb-3">
                Selecciona las canciones nuevas a importar (las existentes se vincularán al álbum):
              </h4>
              {albumData.songs.map((song, index) => {
                const alreadyExists = Boolean(findExistingSong(song.title));

                return (
                  <div
                    key={index}
                    className={`flex items-center gap-3 p-3 rounded-lg border transition ${
                      alreadyExists
                        ? 'bg-[var(--bg-surface-subtle)]/50 border-[var(--border-subtle)] opacity-75'
                        : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      id={`song-${index}`}
                      checked={alreadyExists ? true : selectedSongs.has(index.toString())}
                      onChange={() => handleToggleSong(index.toString())}
                      disabled={alreadyExists || importStatus === 'processing'}
                      className="w-4 h-4 accent-[var(--accent-primary)] rounded cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                    <label
                      htmlFor={`song-${index}`}
                      className="flex-1 cursor-pointer text-[var(--text-primary)] select-none flex items-center justify-between gap-2"
                    >
                      <span className="text-sm font-medium">
                        {index + 1}. {song.title}
                      </span>
                      <span className="text-xs text-[var(--text-muted)] font-mono shrink-0">
                        {song.duration ? `${song.duration} ` : ''}
                        {alreadyExists ? '(ya existe · se vinculará)' : ''}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      {(albumData || (isModal && onClose)) && (
        <div
          className={`flex gap-3 p-6 border-t border-[var(--border-subtle)] ${
            isModal ? 'bg-[var(--bg-modal)]' : 'bg-[var(--bg-surface-subtle)]/60'
          }`}
        >
          {(albumData || onClose) && (
            <button
              type="button"
              onClick={() => {
                if (albumData) {
                  setAlbumData(null);
                  setSelectedSongs(new Set());
                } else {
                  onClose?.();
                }
              }}
              disabled={importStatus === 'processing'}
              className="flex-1 px-4 py-2 bg-[var(--button-secondary-bg)] hover:bg-[var(--button-secondary-hover-bg)] border border-[var(--button-secondary-border)] disabled:opacity-50 text-[var(--button-secondary-text)] rounded-lg transition font-medium cursor-pointer"
            >
              {albumData ? 'Atrás' : 'Cancelar'}
            </button>
          )}

          {albumData && (
            <button
              type="button"
              onClick={handleImportSongs}
              disabled={albumData.songs.length === 0 || importStatus === 'processing'}
              className="flex-1 px-4 py-2 bg-[var(--button-primary-bg)] hover:bg-[var(--button-primary-hover-bg)] disabled:bg-[var(--button-primary-disabled-bg)] disabled:text-[var(--button-primary-disabled-text)] text-[var(--button-primary-text)] rounded-lg transition font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              {importStatus === 'processing' ? (
                <>
                  <Loader size={18} className="animate-spin" />
                  Importando y sincronizando...
                </>
              ) : (
                <>
                  <Download size={18} />
                  {selectedSongs.size > 0
                    ? `Importar ${selectedSongs.size} canción${selectedSongs.size !== 1 ? 'es' : ''} y guardar álbum`
                    : 'Guardar Álbum y Vincular Canciones'}
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const SpotifyAlbumImportModal: React.FC<SpotifyAlbumImportModalProps> = ({
  isOpen,
  onClose,
  onImport,
  existingSongs
}) => {
  const { isAuthor } = useAuth();

  if (!isOpen) return null;

  if (!isAuthor) {
    return (
      <AccessibleModal
        isOpen={isOpen}
        onClose={onClose}
        titleId="spotify-import-restricted-title"
        backdropClassName="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4"
        panelClassName="bg-[var(--bg-modal)] border border-[var(--border-subtle)] rounded-2xl p-6 sm:p-8 max-w-md w-full shadow-[var(--modal-shadow)] text-[var(--text-primary)]"
      >
        <div className="flex items-center gap-3 text-[var(--accent-primary)] mb-4">
          <AlertCircle size={24} />
          <h2 id="spotify-import-restricted-title" className="font-serif text-lg font-bold text-[var(--text-primary)]">
            Acceso restringido
          </h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)] mb-6">
          Solo los autores pueden importar canciones de discos de Spotify.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="w-full px-4 py-2 bg-[var(--button-secondary-bg)] hover:bg-[var(--button-secondary-hover-bg)] border border-[var(--button-secondary-border)] text-[var(--button-secondary-text)] rounded-lg transition font-medium cursor-pointer"
        >
          Cerrar
        </button>
      </AccessibleModal>
    );
  }

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId="spotify-import-modal-title"
      backdropClassName="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 overflow-y-auto p-3 sm:p-6"
      panelClassName="relative w-full max-w-2xl flex justify-center"
    >
      <SpotifyAlbumImportWorkspace
        onImport={onImport}
        existingSongs={existingSongs}
        onClose={onClose}
        mode="modal"
      />
    </AccessibleModal>
  );
};
