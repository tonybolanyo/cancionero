import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Save,
  Trash2,
  ChevronUp,
  ChevronDown,
  Disc,
  AlertCircle,
  Music,
  Clock,
  Link as LinkIcon,
  UploadCloud,
  Image as ImageIcon,
  X,
  CheckCircle2,
  Loader2,
  ListPlus
} from 'lucide-react';
import {
  Album,
  AlbumCoverCommitPayload,
  AlbumCoverSet,
  AlbumTrack
} from '../types/album';
import { Song } from '../types/song';
import { useAppNavigation } from '../context/NavigationContext';
import { useAuth } from '../context/AuthContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { ResponsiveAlbumCover } from '../components/ResponsiveAlbumCover';
import {
  ALBUM_DETAIL_COVER_SIZES,
  collectCoverRepoPaths,
  formatBytesCompact,
  ProcessedAlbumCoverResult,
  registerSessionCoverPreviews,
  remapProcessedCoverAlbumId,
  sanitizeAlbumSlug
} from '../utils/albumCover';
import { processAlbumCoverFile } from '../utils/coverImageProcessor';
import { useStreamingAlbumDurations } from '../hooks/useStreamingAlbumDurations';
import {
  buildAlbumTracksFromSongs,
  resolveAlbumDuration,
  resolveTrackDuration,
  resolveUploadedAudioDurationSeconds
} from '../utils/albumDuration';
import { formatDurationSeconds } from '../utils/songListMetadata';
import { MONTH_OPTIONS, normalizeMonth } from '../utils/releaseDate';
import { BatchAddSongsToAlbumModal } from '../components/modals/BatchAddSongsToAlbumModal';

interface AlbumEditorPageProps {
  album: Album | null;
  songs: Song[];
  albums?: Album[];
  onSave: (album: Album, coverCommit?: AlbumCoverCommitPayload) => Promise<void> | void;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export const AlbumEditorPage: React.FC<AlbumEditorPageProps> = ({
  album,
  songs,
  albums = [],
  onSave
}) => {
  const { navigate, goBack, previousRoute, canGoBack, registerNavigationGuard } = useAppNavigation();
  const { isAuthor, token } = useAuth();
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const dirtyBypassRef = useRef<boolean>(false);

  // Form states - ONLY title is mandatory
  const [title, setTitle] = useState(album?.title || '');
  const [artist, setArtist] = useState(album?.artist || 'Tony Bolaño');
  const [year, setYear] = useState<number | ''>(album?.year ?? new Date().getFullYear());
  const [month, setMonth] = useState<number | ''>(() => normalizeMonth(album?.month) ?? '');
  const [coverImage, setCoverImage] = useState(album?.coverImage || '');
  const [coverSrcSet, setCoverSrcSet] = useState<AlbumCoverSet | undefined>(album?.coverSrcSet);
  const [pendingProcessedCover, setPendingProcessedCover] = useState<ProcessedAlbumCoverResult | null>(null);
  const [coverPreviewDataUrl, setCoverPreviewDataUrl] = useState<string | undefined>(undefined);
  const [isProcessingCover, setIsProcessingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [isDraggingCover, setIsDraggingCover] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [spotifyUrl, setSpotifyUrl] = useState(album?.spotifyUrl || '');
  const [youtubeUrl, setYoutubeUrl] = useState(album?.youtubeUrl || '');
  const [appleMusicUrl, setAppleMusicUrl] = useState(album?.appleMusicUrl || '');
  const [soundcloudUrl, setSoundcloudUrl] = useState(album?.soundcloudUrl || '');
  const [notes, setNotes] = useState(album?.notes || '');
  const [tracks, setTracks] = useState<AlbumTrack[]>(album?.tracks || []);

  const [selectedCatalogSongId, setSelectedCatalogSongId] = useState<string>('');
  const [newCustomTitle, setNewCustomTitle] = useState('');
  const [newCustomDuration, setNewCustomDuration] = useState('');
  const [isBatchAddOpen, setIsBatchAddOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentAlbumSignature = useMemo(
    () =>
      JSON.stringify({
        title,
        artist,
        year,
        month,
        coverImage,
        hasPendingCover: Boolean(pendingProcessedCover),
        spotifyUrl,
        youtubeUrl,
        appleMusicUrl,
        soundcloudUrl,
        notes,
        tracks: tracks.map((t) => ({ id: t.id, songId: t.songId, title: t.title, duration: t.duration || '' }))
      }),
    [title, artist, year, month, coverImage, pendingProcessedCover, spotifyUrl, youtubeUrl, appleMusicUrl, soundcloudUrl, notes, tracks]
  );
  const [baselineAlbumSignature] = useState<string>(currentAlbumSignature);
  const isDirty = currentAlbumSignature !== baselineAlbumSignature;

  // Save handler declared below after tracklist helpers; keep a ref so guard stays stable
  const saveDraftRef = useRef<() => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!isAuthor) return;
    return registerNavigationGuard(
      'album-editor',
      () => !dirtyBypassRef.current && isDirty,
      {
        onSaveAndContinue: () => saveDraftRef.current()
      }
    );
  }, [isAuthor, isDirty, registerNavigationGuard]);

  const previewAlbumId = useMemo(
    () => album?.id || sanitizeAlbumSlug(title || 'nuevo-album'),
    [album?.id, title]
  );

  const draftAlbumList = useMemo<Album[]>(
    () => [
      {
        id: previewAlbumId,
        title: title.trim() || 'Álbum',
        artist: artist.trim() || undefined,
        year: typeof year === 'number' && !isNaN(year) ? year : undefined,
        month: normalizeMonth(month),
        spotifyUrl: spotifyUrl.trim() || undefined,
        soundcloudUrl: soundcloudUrl.trim() || undefined,
        tracks
      }
    ],
    [previewAlbumId, title, artist, year, month, spotifyUrl, soundcloudUrl, tracks]
  );

  const streamingDurationOptions = useStreamingAlbumDurations(draftAlbumList, songs);

  const durationSummary = useMemo(
    () => resolveAlbumDuration(draftAlbumList[0], songs, streamingDurationOptions),
    [draftAlbumList, songs, streamingDurationOptions]
  );

  const handleProcessCoverFile = async (file: File) => {
    setCoverError(null);
    setIsProcessingCover(true);
    try {
      const processed = await processAlbumCoverFile(file, previewAlbumId, token);
      setPendingProcessedCover(processed);
      setCoverSrcSet(processed.coverSet);
      setCoverImage(processed.coverImage);

      // Build immediate in-memory preview from the 640w (or largest) WebP/JPEG file
      const previewCandidate =
        processed.files.find((f) => f.format === 'webp' && f.width >= 480) ||
        processed.files.find((f) => f.format === 'webp') ||
        processed.files[0];
      if (previewCandidate) {
        const mime =
          previewCandidate.format === 'webp'
            ? 'image/webp'
            : previewCandidate.format === 'png'
              ? 'image/png'
              : 'image/jpeg';
        setCoverPreviewDataUrl(`data:${mime};base64,${previewCandidate.base64Content}`);
      }
    } catch (err: any) {
      setCoverError(err?.message || 'No se pudo procesar la imagen de portada.');
    } finally {
      setIsProcessingCover(false);
    }
  };

  const handleCoverFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleProcessCoverFile(file);
    }
    e.target.value = '';
  };

  const handleCoverDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingCover(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleProcessCoverFile(file);
    }
  };

  const handleClearCover = () => {
    setCoverImage('');
    setCoverSrcSet(undefined);
    setPendingProcessedCover(null);
    setCoverPreviewDataUrl(undefined);
    setCoverError(null);
  };

  const handleExternalUrlChange = (val: string) => {
    setCoverImage(val);
    setCoverSrcSet(undefined);
    setPendingProcessedCover(null);
    setCoverPreviewDataUrl(undefined);
    setCoverError(null);
  };

  // Add song from catalog
  const handleAddSongFromCatalog = () => {
    if (!selectedCatalogSongId) return;
    const catalogSong = songs.find(s => s.id === selectedCatalogSongId);
    if (!catalogSong) return;

    const resolved = resolveTrackDuration(
      {
        id: 'tmp',
        songId: catalogSong.id,
        title: catalogSong.title,
        order: tracks.length + 1,
        duration: catalogSong.duration
      },
      catalogSong,
      draftAlbumList[0],
      streamingDurationOptions
    );
    const audioSec = resolveUploadedAudioDurationSeconds(
      catalogSong,
      undefined,
      streamingDurationOptions.probedAudioDurations
    );

    const newTrack: AlbumTrack = {
      id: `track-${Date.now()}`,
      songId: catalogSong.id,
      title: catalogSong.title,
      order: tracks.length + 1,
      duration: catalogSong.duration || resolved.duration || '',
      spotifyDuration:
        resolved.source === 'spotify' ? resolved.duration : catalogSong.spotifyDuration,
      soundcloudDuration:
        resolved.source === 'soundcloud' ? resolved.duration : catalogSong.soundcloudDuration,
      audioDuration: audioSec ? formatDurationSeconds(audioSec) : undefined
    };

    setTracks([...tracks, newTrack]);
    setSelectedCatalogSongId('');
  };

  // Add manual track
  const handleAddManualTrack = () => {
    if (!newCustomTitle.trim()) return;

    const newTrack: AlbumTrack = {
      id: `track-${Date.now()}`,
      title: newCustomTitle.trim(),
      order: tracks.length + 1,
      duration: newCustomDuration.trim() || undefined
    };

    setTracks([...tracks, newTrack]);
    setNewCustomTitle('');
    setNewCustomDuration('');
  };

  const handleRemoveTrack = (index: number) => {
    const updated = tracks.filter((_, i) => i !== index).map((t, i) => ({
      ...t,
      order: i + 1
    }));
    setTracks(updated);
  };

  const handleMoveTrack = (index: number, direction: 'up' | 'down') => {
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === tracks.length - 1) return;

    const newIndex = direction === 'up' ? index - 1 : index + 1;
    const reordered = [...tracks];
    const item = reordered.splice(index, 1)[0];
    reordered.splice(newIndex, 0, item);

    // Reassign order
    const updated = reordered.map((t, i) => ({
      ...t,
      order: i + 1
    }));
    setTracks(updated);
  };

  const handleTrackChange = (index: number, field: keyof AlbumTrack, value: any) => {
    const updated = [...tracks];
    updated[index] = {
      ...updated[index],
      [field]: value
    };
    setTracks(updated);
  };

  const saveAlbumDraft = useCallback(
    async (options?: { skipNavigate?: boolean }): Promise<boolean> => {
      if (isSaving || isProcessingCover) return false;
      setError(null);

      // Validation: Solo el título es obligatorio
      if (!title.trim()) {
        setError('El título del álbum es obligatorio.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return false;
      }

      if (!isAuthor) return false;

      const albumId = album?.id || slugify(title) || `album-${Date.now()}`;
      const previousRepoPaths = collectCoverRepoPaths(album?.coverSrcSet);

      let finalCoverImage = coverImage.trim() || undefined;
      let finalCoverSrcSet = coverSrcSet;
      let coverCommit: AlbumCoverCommitPayload | undefined;

      if (pendingProcessedCover) {
        const remapped = remapProcessedCoverAlbumId(pendingProcessedCover, albumId);
        registerSessionCoverPreviews(remapped.files);
        finalCoverImage = remapped.coverImage;
        finalCoverSrcSet = remapped.coverSet;

        const newRepoPaths = new Set(remapped.files.map(f => f.repoPath));
        const deletePaths = previousRepoPaths.filter(p => !newRepoPaths.has(p));

        coverCommit = {
          albumId,
          files: remapped.files,
          deletePaths
        };
      } else if (!finalCoverSrcSet && previousRepoPaths.length > 0) {
        coverCommit = {
          albumId,
          files: [],
          deletePaths: previousRepoPaths
        };
      }

      const savedAlbum: Album = {
        id: albumId,
        title: title.trim(),
        artist: artist.trim() || undefined,
        year: typeof year === 'number' && !isNaN(year) ? year : undefined,
        month: normalizeMonth(month),
        coverImage: finalCoverImage,
        coverSrcSet: finalCoverSrcSet,
        spotifyUrl: spotifyUrl.trim() || undefined,
        youtubeUrl: youtubeUrl.trim() || undefined,
        appleMusicUrl: appleMusicUrl.trim() || undefined,
        soundcloudUrl: soundcloudUrl.trim() || undefined,
        notes: notes.trim() || undefined,
        tracks: tracks.map((t, idx) => {
          const linkedSong = t.songId ? songs.find(s => s.id === t.songId) : undefined;
          const resolved = resolveTrackDuration(t, linkedSong, draftAlbumList[0], streamingDurationOptions);
          const audioSec = resolveUploadedAudioDurationSeconds(
            linkedSong,
            t,
            streamingDurationOptions.probedAudioDurations
          );
          return {
            ...t,
            order: idx + 1,
            duration: t.duration?.trim() || resolved.duration || undefined,
            spotifyDuration:
              resolved.source === 'spotify'
                ? resolved.duration
                : t.spotifyDuration || linkedSong?.spotifyDuration,
            soundcloudDuration:
              resolved.source === 'soundcloud'
                ? resolved.duration
                : t.soundcloudDuration || linkedSong?.soundcloudDuration,
            audioDuration: audioSec ? formatDurationSeconds(audioSec) : t.audioDuration
          };
        }),
        createdAt: album?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      setIsSaving(true);
      try {
        await onSave(savedAlbum, coverCommit);
        dirtyBypassRef.current = true;
        if (!options?.skipNavigate) {
          if (canGoBack && previousRoute?.name === 'album-detail' && previousRoute.albumId === albumId) {
            goBack({ name: 'album-detail', albumId });
          } else {
            navigate({ name: 'album-detail', albumId }, { replace: true });
          }
        }
        return true;
      } catch (saveErr: any) {
        setError(saveErr?.message || 'No se pudo guardar el álbum.');
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [
      isSaving,
      isProcessingCover,
      title,
      isAuthor,
      album,
      coverImage,
      coverSrcSet,
      pendingProcessedCover,
      artist,
      year,
      month,
      spotifyUrl,
      youtubeUrl,
      appleMusicUrl,
      soundcloudUrl,
      notes,
      tracks,
      songs,
      draftAlbumList,
      streamingDurationOptions,
      onSave,
      canGoBack,
      previousRoute,
      goBack,
      navigate
    ]
  );

  saveDraftRef.current = () => saveAlbumDraft({ skipNavigate: true });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void saveAlbumDraft();
  };

  if (!isAuthor) {
    return (
      <AuthorAccessGuard
        title="Editor de Álbumes Reservado al Autor"
        description="La creación y edición de álbumes y listas de canciones está reservada exclusivamente para el autor propietario."
      />
    );
  }

  const totalPendingBytes = pendingProcessedCover
    ? pendingProcessedCover.files.reduce((sum, f) => sum + (f.bytes || 0), 0)
    : 0;
  const webpVariants = coverSrcSet?.webp || [];
  const hasAnyCover = Boolean(coverPreviewDataUrl || coverSrcSet || coverImage.trim());
  const isExternalUrlValue = /^https?:\/\//i.test(coverImage.trim());

  return (
    <div className="max-w-[1000px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      {/* Top Header / Actions */}
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => goBack(album ? { name: 'album-detail', albumId: album.id } : { name: 'albums' })}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span>Volver</span>
        </button>

        <div className="flex items-center gap-2.5">
          {isDirty && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--state-warning-bg)] text-[var(--state-warning-text)] border border-[var(--state-warning-border)] text-[11px] font-medium whitespace-nowrap"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Cambios sin guardar</span>
            </span>
          )}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSaving || isProcessingCover}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 rounded-lg transition-colors cursor-pointer shadow-sm"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Guardando...' : 'Guardar Álbum'}</span>
          </button>
        </div>
      </div>

      <div className="mb-6">
        <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-1">
          {album ? 'Editar Información' : 'Crear Agrupación'}
        </div>
        <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
          {album ? `Editar Álbum: ${album.title}` : 'Nuevo Álbum'}
        </h1>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Completa los datos del disco. Recuerda que <strong className="text-[var(--text-primary)]">solo el título es obligatorio</strong>; los demás campos son opcionales.
        </p>
      </div>

      {error && (
        <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Datos Principales */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
          <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Disc className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Información General</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Título (Obligatorio) */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                Título del Álbum <span className="text-rose-500">* (Obligatorio)</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="ej. Cartas sin sello"
                required
                className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>

            {/* Artista (Opcional) */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Artista del Álbum <span className="text-[var(--text-muted)] font-normal">(Opcional)</span>
              </label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="ej. Tony Bolaño"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>

            {/* Año y Mes de publicación (Opcionales) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Año de Publicación <span className="text-[var(--text-muted)] font-normal">(Opcional)</span>
                </label>
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                  placeholder="ej. 2024"
                  min="1900"
                  max="2100"
                  className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="album-release-month"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  Mes <span className="text-[var(--text-muted)] font-normal">(Opcional)</span>
                </label>
                <select
                  id="album-release-month"
                  value={month}
                  onChange={(e) => setMonth(normalizeMonth(e.target.value) ?? '')}
                  className="w-full px-3 py-2.5 text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)]"
                >
                  <option value="">-- Sin mes --</option>
                  {MONTH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Portada / Cover Image Upload + Responsive SrcSet */}
            <div className="sm:col-span-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Imagen de Portada <span className="text-[var(--text-muted)] font-normal">(Opcional · se guarda en Git con variantes srcset)</span>
                </label>
                {hasAnyCover && (
                  <button
                    type="button"
                    onClick={handleClearCover}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-500 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Quitar portada</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4 items-start">
                {/* Cover Preview Frame */}
                <div className="relative aspect-square w-44 mx-auto md:mx-0 rounded-xl overflow-hidden bg-gradient-to-br from-stone-900 via-stone-800 to-stone-950 border border-[var(--border-subtle)] shadow-md flex items-center justify-center">
                  {hasAnyCover ? (
                    <ResponsiveAlbumCover
                      album={{
                        id: previewAlbumId,
                        title: title || 'Portada del álbum',
                        coverImage: coverImage.trim() || undefined,
                        coverSrcSet
                      }}
                      sizes={ALBUM_DETAIL_COVER_SIZES}
                      previewOverrideUrl={coverPreviewDataUrl}
                      className="w-full h-full object-cover"
                      loading="eager"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-stone-400 p-4 text-center">
                      <ImageIcon className="w-8 h-8 mb-1.5 opacity-60" />
                      <span className="text-[11px]">Sin portada</span>
                    </div>
                  )}

                  {isProcessingCover && (
                    <div className="absolute inset-0 bg-black/70 backdrop-blur-xs flex flex-col items-center justify-center text-white p-3 text-center">
                      <Loader2 className="w-6 h-6 animate-spin mb-1.5" />
                      <span className="text-[11px] font-medium">Optimizando...</span>
                    </div>
                  )}
                </div>

                {/* Upload Dropzone & Responsive Metadata */}
                <div className="space-y-3">
                  <input
                    ref={coverFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    onChange={handleCoverFileInputChange}
                    className="hidden"
                  />

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingCover(true);
                    }}
                    onDragLeave={() => setIsDraggingCover(false)}
                    onDrop={handleCoverDrop}
                    onClick={() => !isProcessingCover && coverFileInputRef.current?.click()}
                    className={`rounded-xl border-2 border-dashed p-4 transition-colors cursor-pointer flex flex-col sm:flex-row items-center justify-between gap-3 ${
                      isDraggingCover
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]'
                        : 'border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/60 bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[var(--accent-subtle)] border border-[var(--accent-border)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                        <UploadCloud className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {isProcessingCover
                            ? 'Redimensionando variantes responsive...'
                            : 'Subir o arrastrar imagen de portada'}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          JPG, PNG, WebP o AVIF (máx. 15 MB) · Genera WebP + JPEG para móvil, escritorio y pantallas 1x/2x/3x
                        </div>
                      </div>
                    </div>

                    <span className="px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] rounded-lg shrink-0">
                      Elegir imagen
                    </span>
                  </div>

                  {coverError && (
                    <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{coverError}</span>
                    </div>
                  )}

                  {coverSrcSet && webpVariants.length > 0 && (
                    <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/25 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {pendingProcessedCover
                              ? 'Portada optimizada lista para guardar en Git'
                              : 'Portada responsive activa en Git'}
                          </span>
                        </span>
                        {pendingProcessedCover && (
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            Original {pendingProcessedCover.originalWidth}×{pendingProcessedCover.originalHeight} · Total {formatBytesCompact(totalPendingBytes)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {webpVariants.map((variant) => (
                          <span
                            key={variant.path}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)]"
                          >
                            <span>{variant.width}w</span>
                            {variant.bytes ? (
                              <span className="text-[var(--text-muted)]">({formatBytesCompact(variant.bytes)})</span>
                            ) : null}
                          </span>
                        ))}
                      </div>

                      <p className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                        Git: public/covers/{previewAlbumId}/ ({coverSrcSet.webp.length} WebP + {coverSrcSet.fallback.length} JPEG)
                      </p>
                    </div>
                  )}

                  {/* Optional External URL input */}
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                      O usa una URL externa directa (opcional):
                    </label>
                    <input
                      type="text"
                      value={isExternalUrlValue ? coverImage : ''}
                      onChange={(e) => handleExternalUrlChange(e.target.value)}
                      placeholder="https://... (opcional si prefieres enlazar una URL externa)"
                      className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Plataformas de Streaming (Spotify, YouTube, Apple Music, SoundCloud) */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
          <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
            <LinkIcon className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Enlaces a Plataformas de Streaming (Opcionales)</span>
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Añade enlaces directos a las plataformas donde esté publicado el álbum.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Spotify */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Enlace a Spotify
              </label>
              <input
                type="url"
                value={spotifyUrl}
                onChange={(e) => setSpotifyUrl(e.target.value)}
                placeholder="https://open.spotify.com/album/..."
                className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[#1DB954] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>

            {/* YouTube */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Enlace a YouTube
              </label>
              <input
                type="url"
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="https://youtube.com/..."
                className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[#FF0000] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>

            {/* Apple Music */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Enlace a Apple Music
              </label>
              <input
                type="url"
                value={appleMusicUrl}
                onChange={(e) => setAppleMusicUrl(e.target.value)}
                placeholder="https://music.apple.com/..."
                className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[#FA243C] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>

            {/* SoundCloud */}
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Enlace a SoundCloud
              </label>
              <input
                type="url"
                value={soundcloudUrl}
                onChange={(e) => setSoundcloudUrl(e.target.value)}
                placeholder="https://soundcloud.com/..."
                className="w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[#FF5500] focus:outline-none transition-colors text-[var(--text-primary)]"
              />
            </div>
          </div>
        </div>

        {/* Notas de Publicación (o acerca de) */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
          <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
            <span>Notas de Publicación (o acerca de)</span>
            <span className="text-xs font-normal text-[var(--text-muted)]">(Opcional)</span>
          </h2>
          <textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Historia del disco, contexto de grabación, instrumentación, dedicatoria o conceptos poéticos..."
            className="w-full px-3.5 py-2.5 text-xs sm:text-sm rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none transition-colors text-[var(--text-primary)] leading-relaxed resize-y"
          />
        </div>

        {/* Listado de Canciones (con orden, duración y enlace a la ficha de la canción) */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-serif font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Music className="w-4 h-4 text-[var(--accent-primary)]" />
                <span>Listado de Canciones del Álbum</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Organiza las canciones con su orden y duración. Se enlazarán automáticamente a la ficha de cada tema.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[var(--accent-primary)] font-semibold">
              {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'}
              {durationSummary.totalDurationLabel ? ` · ${durationSummary.totalDurationLabel}` : ''}
            </span>
          </div>

          {/* Add Track Controls */}
          <div className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">Añadir Canción al Álbum:</div>
              <button
                type="button"
                onClick={() => setIsBatchAddOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] bg-[var(--accent-subtle)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] border border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer"
                title="Seleccionar múltiples canciones del catálogo para añadirlas en lote"
              >
                <ListPlus className="w-3.5 h-3.5" />
                <span>Añadir varias en lote</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2.5">
              {/* Option A: Select from existing catalog */}
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={selectedCatalogSongId}
                  onChange={(e) => setSelectedCatalogSongId(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                >
                  <option value="">-- Seleccionar canción existente del catálogo --</option>
                  {songs
                    .filter(s => !tracks.some(t => t.songId === s.id))
                    .map(song => {
                      const previewResolved = resolveTrackDuration(
                        {
                          id: `opt-${song.id}`,
                          songId: song.id,
                          title: song.title,
                          order: 1,
                          duration: song.duration
                        },
                        song,
                        draftAlbumList[0],
                        streamingDurationOptions
                      );
                      return (
                        <option key={song.id} value={song.id}>
                          {song.title} {song.key ? `(${song.key})` : ''}{' '}
                          {previewResolved.duration ? `· ${previewResolved.duration}` : ''}
                        </option>
                      );
                    })}
                </select>
                <button
                  type="button"
                  onClick={handleAddSongFromCatalog}
                  disabled={!selectedCatalogSongId}
                  className="px-3.5 py-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  + Añadir del catálogo
                </button>
              </div>

              {/* Option B: Add custom track */}
              <div className="flex flex-col sm:flex-row gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-[var(--border-subtle)]">
                <input
                  type="text"
                  value={newCustomTitle}
                  onChange={(e) => setNewCustomTitle(e.target.value)}
                  placeholder="Título libre..."
                  className="px-3 py-2 text-xs rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                />
                <input
                  type="text"
                  value={newCustomDuration}
                  onChange={(e) => setNewCustomDuration(e.target.value)}
                  placeholder="3:45"
                  className="w-20 px-2 py-2 text-xs font-mono text-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddManualTrack}
                  disabled={!newCustomTitle.trim()}
                  className="px-3 py-2 text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  + Libre
                </button>
              </div>
            </div>
          </div>

          {/* Ordered Tracklist Table */}
          {tracks.length > 0 ? (
            <div className="border border-[var(--border-subtle)] rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]">
              {tracks.map((track, idx) => {
                const song = track.songId ? songs.find(s => s.id === track.songId) : undefined;
                const resolvedTrack = resolveTrackDuration(
                  track,
                  song,
                  draftAlbumList[0],
                  streamingDurationOptions
                );
                const sourceLabel =
                  resolvedTrack.source === 'spotify'
                    ? 'Spotify'
                    : resolvedTrack.source === 'soundcloud'
                      ? 'SoundCloud'
                      : resolvedTrack.source === 'audio'
                        ? 'Audio'
                        : null;
                return (
                  <div
                    key={track.id || idx}
                    className="p-3 bg-[var(--bg-surface)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 group"
                  >
                    {/* Order & Reorder arrows */}
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="w-6 font-mono text-xs tabular-nums text-[var(--text-muted)] text-center font-bold">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => handleMoveTrack(idx, 'up')}
                          disabled={idx === 0}
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer"
                          title="Subir orden"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveTrack(idx, 'down')}
                          disabled={idx === tracks.length - 1}
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer"
                          title="Bajar orden"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Track Title input */}
                    <div className="flex-1 min-w-[200px]">
                      <input
                        type="text"
                        value={track.title}
                        onChange={(e) => handleTrackChange(idx, 'title', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-medium rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                      {song && (
                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5 block">
                          ✓ Vinculada a ficha: {song.id}.md
                        </span>
                      )}
                    </div>

                    {/* Duration input */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        value={track.duration || ''}
                        onChange={(e) => handleTrackChange(idx, 'duration', e.target.value)}
                        placeholder={resolvedTrack.duration || '0:00'}
                        title={
                          sourceLabel && resolvedTrack.duration
                            ? `Duración detectada (${sourceLabel}: ${resolvedTrack.duration})`
                            : 'Duración de la pista (mm:ss)'
                        }
                        className="w-16 px-2 py-1.5 text-xs font-mono text-center rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                      {!track.duration?.trim() && sourceLabel && resolvedTrack.duration && (
                        <span className="text-[10px] font-mono text-[var(--text-muted)] hidden sm:inline">
                          {sourceLabel}
                        </span>
                      )}
                    </div>

                    {/* Delete track button */}
                    <button
                      type="button"
                      onClick={() => handleRemoveTrack(idx)}
                      className="p-1.5 text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 rounded transition-colors cursor-pointer shrink-0"
                      title="Quitar canción de este álbum"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-6 text-xs text-[var(--text-muted)] italic">
              Aún no has agregado canciones a este álbum. Selecciona canciones del catálogo o ingresa pistas arriba.
            </div>
          )}
        </div>

        {/* Bottom Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => goBack(album ? { name: 'album-detail', albumId: album.id } : { name: 'albums' })}
            className="px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--border-medium)] transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSaving || isProcessingCover}
            className="px-5 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 rounded-lg transition-colors cursor-pointer shadow-sm flex items-center gap-2"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{isSaving ? 'Guardando...' : 'Guardar Álbum'}</span>
          </button>
        </div>
      </form>

      <BatchAddSongsToAlbumModal
        isOpen={isBatchAddOpen}
        onClose={() => setIsBatchAddOpen(false)}
        albumTitle={title.trim() || album?.title || 'Nuevo Álbum'}
        albumId={album?.id || previewAlbumId}
        songs={songs}
        albums={albums.length > 0 ? albums : draftAlbumList}
        excludedSongIds={tracks.map((t) => t.songId).filter((id): id is string => Boolean(id))}
        onConfirmAdd={(selectedSongs) => {
          setTracks((prev) =>
            buildAlbumTracksFromSongs(prev, selectedSongs, draftAlbumList[0], streamingDurationOptions)
          );
        }}
      />
    </div>
  );
};
