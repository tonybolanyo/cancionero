import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Disc,
  Calendar,
  User,
  Clock,
  Music,
  ExternalLink,
  Edit3,
  Trash2,
  Plus,
  ListPlus,
  Play,
  Pause,
  ChevronRight,
  FileText,
  Share2,
  Check,
  BookOpen,
  FileDown,
  SlidersHorizontal,
  Printer,
  Loader2,
  Headphones,
  Archive
} from 'lucide-react';
import { Album } from '../types/album';
import { Song } from '../types/song';
import { useAppNavigation } from '../context/NavigationContext';
import { PageBackNav } from '../components/routing/PageBackNav';
import { useAuth } from '../context/AuthContext';
import { useLocale } from '../context/LocaleContext';
import { isValidPlayableAudioUrl, AccidentalPreference } from '../utils/markdownParser';
import { isSafeExternalUrl } from '../utils/authConfig';
import { ResponsiveAlbumCover } from '../components/ResponsiveAlbumCover';
import { ALBUM_DETAIL_COVER_SIZES } from '../utils/albumCover';
import {
  SongbookColumnLayout,
  resolveAlbumSongsInOrder,
  exportAlbumSongbookToPdfFile,
  exportSongbookToAtrilPrint
} from '../utils/songbookPdf';
import { siteMetadata } from '../utils/siteConfig';
import { useStreamingAlbumDurations } from '../hooks/useStreamingAlbumDurations';
import {
  normalizeTitleForDurationMatch,
  resolveTrackDuration
} from '../utils/albumDuration';
import { formatYearMonth } from '../utils/releaseDate';
import { ListeningQueueModal } from '../components/modals/ListeningQueueModal';
import { exportSetlistZipBundle } from '../utils/setlistExport';

import { retryDynamicImport } from '../utils/lazyWithRetry';

const BatchAddSongsToAlbumModal = lazy(() =>
  retryDynamicImport(() =>
    import('../components/modals/BatchAddSongsToAlbumModal').then((m) => ({
      default: m.BatchAddSongsToAlbumModal
    }))
  )
);

interface AlbumDetailPageProps {
  album: Album;
  songs: Song[];
  albums?: Album[];
  onEditAlbum?: (album: Album) => void;
  onDeleteAlbum?: (album: Album) => void;
  onSelectSong?: (song: Song) => void;
  onBatchAddSongs?: (album: Album, selectedSongs: Song[]) => Promise<void> | void;
}

export const AlbumDetailPage: React.FC<AlbumDetailPageProps> = ({
  album,
  songs,
  albums = [],
  onEditAlbum,
  onDeleteAlbum,
  onSelectSong,
  onBatchAddSongs
}) => {
  const { navigate, previousRoute } = useAppNavigation();
  const { isAuthor } = useAuth();
  const { t } = useLocale();
  const [copiedLink, setCopiedLink] = useState(false);
  const [isBatchAddOpen, setIsBatchAddOpen] = useState(false);
  const [isListeningQueueOpen, setIsListeningQueueOpen] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopActiveAudio = React.useCallback((target?: HTMLAudioElement | null) => {
    const audioToStop = target ?? audioRef.current;
    if (audioToStop) {
      audioToStop.onerror = null;
      audioToStop.onended = null;
      try {
        audioToStop.pause();
        audioToStop.removeAttribute('src');
        audioToStop.load();
      } catch {
        // Ignore cleanup errors on detached audio elements
      }
      if (audioRef.current === audioToStop) {
        audioRef.current = null;
      }
    }
    setPlayingTrackId(null);
    setAudioElement(null);
  }, []);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.onerror = null;
        audioRef.current.onended = null;
        try {
          audioRef.current.pause();
          audioRef.current.removeAttribute('src');
          audioRef.current.load();
        } catch {
          // Ignore unmount cleanup errors
        }
        audioRef.current = null;
      }
    };
  }, [album.id]);

  // Songbook PDF (Atril) export state
  const [isExportingSongbook, setIsExportingSongbook] = useState(false);
  const [showSongbookOptions, setShowSongbookOptions] = useState(false);
  const [chordPosition, setChordPosition] = useState<'above' | 'inline'>('above');
  const [accidentalPreference, setAccidentalPreference] = useState<AccidentalPreference>('sharps');
  const [includeChordDiagrams, setIncludeChordDiagrams] = useState(true);
  const [includeSongNotes, setIncludeSongNotes] = useState(true);
  const [includeLooperSheet, setIncludeLooperSheet] = useState(false);
  const [columnLayout, setColumnLayout] = useState<SongbookColumnLayout>('auto');
  const [songbookFeedback, setSongbookFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Map songId & normalized title to catalog Song
  const songMap = React.useMemo(() => {
    const map = new Map<string, Song>();
    songs.forEach(s => map.set(s.id, s));
    return map;
  }, [songs]);

  const songByTitleMap = React.useMemo(() => {
    const map = new Map<string, Song>();
    songs.forEach((s) => {
      const norm = normalizeTitleForDurationMatch(s.title);
      if (norm && !map.has(norm)) map.set(norm, s);
    });
    return map;
  }, [songs]);

  const singleAlbumList = React.useMemo(() => [album], [album]);
  const streamingDurationOptions = useStreamingAlbumDurations(singleAlbumList, songs);

  // Resolve album tracks strictly in disc order (with Spotify -> SoundCloud -> audio durations)
  const albumSongbook = React.useMemo(
    () => resolveAlbumSongsInOrder(album, songs, streamingDurationOptions),
    [album, songs, streamingDurationOptions]
  );

  const totalDurationText = albumSongbook.totalDurationLabel;

  const handleCopyLink = () => {
    if (typeof window !== 'undefined') {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(window.location.href).catch(() => {});
      }
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handlePlayAudio = (trackId: string, audioUrl?: string) => {
    if (!isValidPlayableAudioUrl(audioUrl)) return;

    if (playingTrackId === trackId && audioElement) {
      stopActiveAudio(audioElement);
      return;
    }

    if (audioRef.current || audioElement) {
      stopActiveAudio(audioRef.current || audioElement);
    }

    try {
      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      audio.onerror = () => {
        console.warn('Audio preview playback error for track:', trackId);
        stopActiveAudio(audio);
      };
      audio.onended = () => {
        stopActiveAudio(audio);
      };
      audio.play().then(() => {
        setPlayingTrackId(trackId);
        setAudioElement(audio);
      }).catch(err => {
        console.warn('Error playing audio preview', err);
        stopActiveAudio(audio);
      });
    } catch (err) {
      console.warn('Could not initialize audio player', err);
      stopActiveAudio();
    }
  };

  const handleDownloadAlbumSongbook = async () => {
    if (albumSongbook.songs.length === 0 || isExportingSongbook) return;
    setIsExportingSongbook(true);
    setSongbookFeedback(null);

    try {
      const result = await exportAlbumSongbookToPdfFile(album, songs, {
        showChords: true,
        chordPosition,
        accidentalPreference,
        includeChordDiagrams,
        includeNotes: includeSongNotes,
        includeLooperSheet,
        looperPedalProfile: 'rc20xl',
        columnLayout
      });
      const missingNote =
        result.missingCount > 0
          ? ` (${result.missingCount} pista${result.missingCount === 1 ? '' : 's'} sin ficha)`
          : '';
      setSongbookFeedback({
        type: 'success',
        message: `Songbook PDF descargado con ${result.exportedCount} canciones en orden del disco${missingNote}.`
      });
      setTimeout(() => setSongbookFeedback(null), 4500);
    } catch (err) {
      console.error('Error generating album songbook PDF:', err);
      setSongbookFeedback({
        type: 'error',
        message: 'No se pudo generar el Songbook PDF. Puedes usar "Imprimir / Vista Atril".'
      });
      setTimeout(() => setSongbookFeedback(null), 5000);
    } finally {
      setIsExportingSongbook(false);
    }
  };

  const handlePrintAlbumSongbook = () => {
    if (albumSongbook.songs.length === 0) return;
    void exportSongbookToAtrilPrint(albumSongbook.songs, {
      album,
      title: album.title,
      subtitle: 'Edición Songbook para Atril · Orden oficial del álbum',
      author: album.artist || siteMetadata.author || 'Tony Bolaño',
      trackNumbers: albumSongbook.trackNumbers,
      showChords: true,
      chordPosition,
      accidentalPreference,
      includeCover: true,
      includeIndex: true,
      includeNotes: includeSongNotes,
      includeLooperSheet,
      looperPedalProfile: 'rc20xl',
      columnLayout
    });
  };

  const handleExportAlbumZip = async () => {
    if (albumSongbook.songs.length === 0 || isExportingZip) return;
    setIsExportingZip(true);
    setSongbookFeedback(null);
    try {
      await exportSetlistZipBundle(albumSongbook.songs, {
        setlistName: album.title,
        accidentalPreference,
        songbookOptions: {
          album,
          title: album.title,
          subtitle: 'Edición Songbook para Atril · Orden oficial del álbum',
          author: album.artist || siteMetadata.author || 'Tony Bolaño',
          trackNumbers: albumSongbook.trackNumbers,
          showChords: true,
          chordPosition,
          accidentalPreference,
          includeCover: true,
          includeIndex: true,
          includeNotes: includeSongNotes,
          includeLooperSheet,
          looperPedalProfile: 'rc20xl',
          columnLayout
        }
      });
      setSongbookFeedback({
        type: 'success',
        message: `Paquete ZIP de "${album.title}" descargado (PDF + ChordPro + Letras + CSV).`
      });
      setTimeout(() => setSongbookFeedback(null), 4500);
    } catch (err) {
      console.error('Error generating album ZIP:', err);
      setSongbookFeedback({
        type: 'error',
        message: 'No se pudo generar el paquete ZIP del álbum.'
      });
      setTimeout(() => setSongbookFeedback(null), 5000);
    } finally {
      setIsExportingZip(false);
    }
  };

  const listeningQueueItems = React.useMemo(
    () =>
      albumSongbook.songs.map((song, idx) => {
        const trackNum = albumSongbook.trackNumbers?.[idx] ?? idx + 1;
        const matchingTrack = album.tracks?.find((t) => t.songId === song.id);
        return {
          song,
          audioUrl: song.audioUrl,
          durationLabel: matchingTrack
            ? resolveTrackDuration(matchingTrack, song, album, streamingDurationOptions)?.duration
            : undefined,
          trackNumber: trackNum
        };
      }),
    [albumSongbook, album.tracks, streamingDurationOptions]
  );

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 animate-fade-in">
      {/* Top Breadcrumb Navigation */}
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav
          fallback={{ name: 'albums' }}
          backLabel={previousRoute?.name === 'albums' ? 'Volver a Álbumes' : 'Volver atrás'}
          extraLink={{
            label: 'Álbumes',
            title: 'Ver discografía completa',
            onClick: () => navigate({ name: 'albums' })
          }}
          secondaryLink={
            previousRoute?.name !== 'albums'
              ? {
                  label: 'Álbumes',
                  title: 'Ver discografía completa',
                  onClick: () => navigate({ name: 'albums' })
                }
              : undefined
          }
        />

        <div className="flex items-center gap-2">
          <button
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--border-medium)] transition-colors cursor-pointer"
            title="Copiar enlace directo al álbum"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedLink ? t('album.linkCopied') : t('album.share')}</span>
          </button>

          {isAuthor && onEditAlbum && (
            <button
              onClick={() => onEditAlbum(album)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Editar Álbum</span>
            </button>
          )}

          {isAuthor && onDeleteAlbum && (
            <button
              onClick={() => onDeleteAlbum(album)}
              className="p-1.5 text-xs text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
              title="Eliminar álbum"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Album Header Block */}
      <header className="grid grid-cols-1 md:grid-cols-[260px_1fr] lg:grid-cols-[320px_1fr] gap-6 sm:gap-10 items-start mb-12">
        {/* Cover / Vinyl graphic */}
        <div className="relative aspect-square w-full max-w-[320px] mx-auto md:mx-0 rounded-2xl overflow-hidden bg-gradient-to-br from-stone-900 via-stone-800 to-stone-950 border border-[var(--border-subtle)] shadow-xl flex items-center justify-center p-4">
          {album.coverImage || album.coverSrcSet ? (
            <ResponsiveAlbumCover
              album={album}
              sizes={ALBUM_DETAIL_COVER_SIZES}
              alt={`Portada del álbum ${album.title}`}
              className="w-full h-full object-cover rounded-xl"
              loading="eager"
              fetchPriority="high"
            />
          ) : (
            <div className="relative w-full h-full rounded-full bg-stone-900 border-4 border-stone-800 flex items-center justify-center shadow-2xl">
              <div className="absolute inset-4 rounded-full border border-stone-700/30" />
              <div className="absolute inset-8 rounded-full border border-stone-700/30" />
              <div className="absolute inset-12 rounded-full border border-stone-700/40" />
              <div className="absolute inset-16 rounded-full border border-stone-700/40" />
              <div className="w-20 h-20 rounded-full bg-[var(--accent-primary)] text-[var(--accent-text)] flex flex-col items-center justify-center shadow-lg p-2 text-center">
                <Disc className="w-7 h-7 mb-0.5 animate-spin-slow opacity-90" />
                <span className="text-[9px] font-mono tracking-tighter truncate max-w-[65px]">{album.title}</span>
              </div>
            </div>
          )}
        </div>

        {/* Album Metadata & Content */}
        <div className="flex flex-col justify-center">
          <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-2">
            Álbum de Estudio
          </div>

          <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-bold text-[var(--text-primary)] tracking-tight mb-3">
            {album.title}
          </h1>

          {/* Unboxed Metadata (Zero-Pill discipline) */}
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-[var(--text-muted)] mb-5">
            {album.artist && (
              <>
                <span className="font-medium text-[var(--text-primary)]">{album.artist}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            {(album.year || album.month) && (
              <>
                <span className="font-mono tabular-nums">{formatYearMonth(album.year, album.month, 'long')}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-mono tabular-nums">{album.tracks?.length || 0} canciones</span>
            {totalDurationText && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{totalDurationText}</span>
              </>
            )}
          </div>

          {/* Songbook PDF (Atril) Action Block */}
          <div className="mb-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadAlbumSongbook()}
                disabled={albumSongbook.songs.length === 0 || isExportingSongbook}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] shadow-sm transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                title={
                  albumSongbook.songs.length === 0
                    ? 'Este álbum todavía no tiene canciones con ficha de letra y acordes'
                    : `Descargar songbook completo de "${album.title}" en PDF con acordes y diagramas en orden del disco`
                }
              >
                {isExportingSongbook ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <BookOpen className="w-4 h-4" />
                )}
                <span>
                  {isExportingSongbook
                    ? t('album.generatingSongbook')
                    : t('album.downloadSongbook')}
                </span>
                {!isExportingSongbook && <FileDown className="w-3.5 h-3.5 opacity-80" />}
              </button>

              <button
                type="button"
                onClick={() => setIsListeningQueueOpen(true)}
                disabled={albumSongbook.songs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-border)] transition-colors cursor-pointer disabled:opacity-45"
                title="Abrir cola de escucha continua con letras sincronizadas del álbum"
              >
                <Headphones className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{t('album.listeningMode')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportAlbumZip()}
                disabled={albumSongbook.songs.length === 0 || isExportingZip}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-medium)] transition-colors cursor-pointer disabled:opacity-45"
                title="Descargar paquete ZIP con PDF de atril, ChordPro, letras planas y CSV"
              >
                <Archive className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>{isExportingZip ? t('album.packingZip') : 'ZIP'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSongbookOptions(prev => !prev)}
                disabled={albumSongbook.songs.length === 0}
                aria-expanded={showSongbookOptions}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer disabled:opacity-45 ${
                  showSongbookOptions
                    ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-medium)]'
                }`}
                title="Configurar formato del songbook (acordes, diagramas, alteraciones o imprimir)"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{t('album.options')}</span>
              </button>
            </div>

            {showSongbookOptions && albumSongbook.songs.length > 0 && (
              <div className="mt-3 p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm space-y-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                  <span className="font-mono uppercase tracking-wider text-[11px] font-semibold text-[var(--text-muted)]">
                    Formato del Songbook ({albumSongbook.songs.length} canciones · orden del disco)
                  </span>
                  <button
                    type="button"
                    onClick={handlePrintAlbumSongbook}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                    title="Abrir diálogo de impresión directa optimizado para atril"
                  >
                    <Printer className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>Imprimir / Vista Atril</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[11px] text-[var(--text-muted)] mb-1.5">
                      Posición de acordes
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setChordPosition('above')}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          chordPosition === 'above'
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Sobre la letra
                      </button>
                      <button
                        type="button"
                        onClick={() => setChordPosition('inline')}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          chordPosition === 'inline'
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        En línea [Am]
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-[11px] text-[var(--text-muted)] mb-1.5">
                      Alteraciones armónicas
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAccidentalPreference('sharps')}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                          accidentalPreference === 'sharps'
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Sostenidos (#)
                      </button>
                      <button
                        type="button"
                        onClick={() => setAccidentalPreference('flats')}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                          accidentalPreference === 'flats'
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Bemoles (b)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={includeChordDiagrams}
                      onChange={(e) => setIncludeChordDiagrams(e.target.checked)}
                      className="accent-[var(--accent-primary)] rounded"
                    />
                    <span>Diagramas de acordes (guitarra)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={includeSongNotes}
                      onChange={(e) => setIncludeSongNotes(e.target.checked)}
                      className="accent-[var(--accent-primary)] rounded"
                    />
                    <span>Notas de interpretación</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={includeLooperSheet}
                      onChange={(e) => setIncludeLooperSheet(e.target.checked)}
                      className="accent-[var(--accent-primary)] rounded"
                    />
                    <span>Guía de Looper (RC-20XL)</span>
                  </label>
                </div>

                <div className="pt-2 border-t border-[var(--border-subtle)]">
                  <span className="block text-[11px] text-[var(--text-muted)] mb-1.5">
                    Disposición en atril (para ahorrar hojas)
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { value: 'auto', label: 'Auto (2 col.)' },
                      { value: 2, label: '2 columnas' },
                      { value: 1, label: '1 columna' }
                    ] as const).map((opt) => (
                      <button
                        key={String(opt.value)}
                        type="button"
                        onClick={() => setColumnLayout(opt.value)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          columnLayout === opt.value
                            ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-surface-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {songbookFeedback && (
              <div
                className={`mt-2.5 px-3.5 py-2 rounded-lg text-xs font-medium border ${
                  songbookFeedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                {songbookFeedback.message}
              </div>
            )}
          </div>

          {/* Streaming Platforms Links */}
          <div className="flex flex-wrap items-center gap-2.5 mb-6">
            {isSafeExternalUrl(album.spotifyUrl) && (
              <a
                href={album.spotifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1DB954]/10 hover:bg-[#1DB954]/20 text-[#1DB954] border border-[#1DB954]/30 text-xs font-medium transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
                </svg>
                <span>Spotify</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}

            {isSafeExternalUrl(album.appleMusicUrl) && (
              <a
                href={album.appleMusicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FA243C]/10 hover:bg-[#FA243C]/20 text-[#FA243C] border border-[#FA243C]/30 text-xs font-medium transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.62-.75 1.04-1.8 0.92-2.85-.9.04-1.98.6-2.62 1.35-.57.65-1.06 1.71-.93 2.73 1 .08 2.02-.48 2.63-1.23z" />
                </svg>
                <span>Apple Music</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}

            {isSafeExternalUrl(album.youtubeUrl) && (
              <a
                href={album.youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FF0000]/10 hover:bg-[#FF0000]/20 text-[#FF0000] border border-[#FF0000]/30 text-xs font-medium transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                </svg>
                <span>YouTube</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}

            {isSafeExternalUrl(album.soundcloudUrl) && (
              <a
                href={album.soundcloudUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FF5500]/10 hover:bg-[#FF5500]/20 text-[#FF5500] border border-[#FF5500]/30 text-xs font-medium transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <path d="M11.56 8.87V17h9.8c1.46 0 2.64-1.18 2.64-2.63 0-1.42-1.12-2.58-2.53-2.63-.3-.88-1.14-1.51-2.13-1.51-.31 0-.6.07-.86.19C17.9 8.21 15.89 6.5 13.5 6.5c-.7 0-1.37.15-1.94.41v1.96zM1.44 13.88C1.2 13.88 1 14.08 1 14.32v1.86c0 .24.2.44.44.44s.44-.2.44-.44v-1.86c0-.24-.2-.44-.44-.44zm1.75-1.22c-.24 0-.44.2-.44.44v3.08c0 .24.2.44.44.44s.44-.2.44-.44V13.1c0-.24-.2-.44-.44-.44zm1.75-1.32c-.24 0-.44.2-.44.44v4.4c0 .24.2.44.44.44s.44-.2.44-.44v-4.4c0-.24-.2-.44-.44-.44zm1.75.14c-.24 0-.44.2-.44.44v4.26c0 .24.2.44.44.44s.44-.2.44-.44v-4.26c0-.24-.2-.44-.44-.44zm1.75-.84c-.24 0-.44.2-.44.44v5.1c0 .24.2.44.44.44s.44-.2.44-.44v-5.1c0-.24-.2-.44-.44-.44zm1.75-1.05c-.24 0-.44.2-.44.44v6.15c0 .24.2.44.44.44s.44-.2.44-.44V10.03c0-.24-.2-.44-.44-.44z" />
                </svg>
                <span>SoundCloud</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}
          </div>

          {/* Publication Notes / Acerca de */}
          {album.notes && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-4.5 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed shadow-sm">
              <div className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] font-semibold mb-1 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Notas de publicación</span>
              </div>
              <p className="whitespace-pre-line">{album.notes}</p>
            </div>
          )}
        </div>
      </header>

      {/* Tracklist Section */}
      <section className="mb-12">
        <div className="flex items-center justify-between gap-4 mb-4 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
              Listado de Canciones
            </h2>
            <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
              ({album.tracks?.length || 0})
            </span>
          </div>

          {isAuthor && (onBatchAddSongs || onEditAlbum) && (
            <div className="flex flex-wrap items-center gap-2.5">
              {onBatchAddSongs && (
                <button
                  type="button"
                  onClick={() => setIsBatchAddOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] bg-[var(--accent-subtle)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)] border border-[var(--accent-border)] rounded-lg transition-colors cursor-pointer"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span>Añadir en lote</span>
                </button>
              )}
              {onEditAlbum && (
                <button
                  type="button"
                  onClick={() => onEditAlbum(album)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Gestionar pistas del álbum</span>
                </button>
              )}
            </div>
          )}
        </div>

        {album.tracks && album.tracks.length > 0 ? (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl overflow-hidden shadow-sm">
            <div className="divide-y divide-[var(--border-subtle)]">
              {albumSongbook.orderedTracks.map((resolvedItem, idx) => {
                const { track, song: resolvedSong } = resolvedItem;
                const song =
                  resolvedSong ||
                  (track.songId ? songMap.get(track.songId) : undefined) ||
                  (track.title
                    ? songByTitleMap.get(normalizeTitleForDurationMatch(track.title))
                    : undefined);
                const orderFormatted = String(track.order || idx + 1).padStart(2, '0');
                const resolvedDuration = resolveTrackDuration(
                  track,
                  song,
                  album,
                  streamingDurationOptions
                );
                const duration = resolvedDuration.duration;
                const durationSourceTitle =
                  resolvedDuration.source === 'spotify'
                    ? 'Duración desde Spotify'
                    : resolvedDuration.source === 'soundcloud'
                      ? 'Duración desde SoundCloud'
                      : resolvedDuration.source === 'audio'
                        ? 'Duración del archivo de audio subido'
                        : undefined;
                const isPlaying = playingTrackId === (track.id || track.songId || `t-${idx}`);

                return (
                  <div
                    key={track.id || `${track.title}-${idx}`}
                    className="p-3.5 sm:p-4 hover:bg-[var(--bg-surface-elevated)] transition-colors flex items-center justify-between gap-3 group"
                  >
                    {/* Track Number & Title */}
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="w-6 font-mono text-xs tabular-nums text-[var(--text-muted)] text-right shrink-0">
                        {orderFormatted}
                      </span>

                      {/* Play preview button if song has audio */}
                      {isValidPlayableAudioUrl(song?.audioUrl) && (
                        <button
                          onClick={() => handlePlayAudio(track.id || track.songId || `t-${idx}`, song?.audioUrl)}
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                            isPlaying
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                              : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-text)]'
                          }`}
                          title={isPlaying ? 'Pausar audio' : 'Reproducir audio de muestra'}
                        >
                          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                        </button>
                      )}

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors truncate">
                            {track.title}
                          </span>
                          {song?.key && (
                            <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                              [{song.key}]
                            </span>
                          )}
                        </div>

                        {/* Subtitle / info */}
                        {song?.tuning && (
                          <div className="text-[11px] text-[var(--text-muted)] truncate hidden sm:block">
                            {song.tuning}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right side: Duration + Enlace a la ficha de la canción */}
                    <div className="flex items-center gap-4 shrink-0">
                      {duration && (
                        <span
                          className="font-mono text-xs tabular-nums text-[var(--text-muted)]"
                          title={durationSourceTitle}
                        >
                          {duration}
                        </span>
                      )}

                      {/* Enlace directo a la ficha de la canción */}
                      {song ? (
                        <button
                          onClick={() => {
                            if (onSelectSong) {
                              onSelectSong(song);
                            } else {
                              navigate({ name: 'song-detail', songId: song.id });
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-text)] hover:bg-[var(--accent-primary)] border border-[var(--accent-border)] hover:border-transparent rounded-lg transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title={`Ver letra, acordes y ficha completa de ${song.title}`}
                        >
                          <span>Ver ficha</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        isAuthor && (
                          <button
                            onClick={() => navigate({ name: 'song-new', initialAlbumId: album.id })}
                            className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-surface-subtle)] rounded transition-colors cursor-pointer"
                            title="Crear ficha en el catálogo"
                          >
                            + Ficha
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="p-8 text-center rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <Music className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" />
            <p className="text-sm text-[var(--text-secondary)] mb-3">Este álbum no tiene canciones añadidas todavía.</p>
            {isAuthor && (onBatchAddSongs || onEditAlbum) && (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {onBatchAddSongs && (
                  <button
                    type="button"
                    onClick={() => setIsBatchAddOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] rounded-lg hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    <span>Añadir canciones en lote</span>
                  </button>
                )}
                {onEditAlbum && (
                  <button
                    type="button"
                    onClick={() => onEditAlbum(album)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg hover:border-[var(--border-medium)] transition-colors cursor-pointer"
                  >
                    Ir al editor del álbum
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {isAuthor && onBatchAddSongs && isBatchAddOpen && (
        <Suspense fallback={null}>
          <BatchAddSongsToAlbumModal
            isOpen={isBatchAddOpen}
            onClose={() => setIsBatchAddOpen(false)}
            albumTitle={album.title}
            albumId={album.id}
            songs={songs}
            albums={albums.length > 0 ? albums : singleAlbumList}
            excludedSongIds={(album.tracks || [])
              .map((t) => t.songId)
              .filter((id): id is string => Boolean(id))}
            onConfirmAdd={(selectedSongs) => onBatchAddSongs(album, selectedSongs)}
          />
        </Suspense>
      )}
      <ListeningQueueModal
        isOpen={isListeningQueueOpen}
        title={album.title}
        subtitle={`${albumSongbook.songs.length} canciones · Orden oficial del álbum`}
        items={listeningQueueItems}
        onSelectSong={onSelectSong}
        onClose={() => setIsListeningQueueOpen(false)}
      />
    </div>
  );
};
